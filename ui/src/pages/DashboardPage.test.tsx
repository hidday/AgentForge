import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: vi.fn(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs, onAction }: { runs: Run[]; onAction?: () => void }) => (
    <div data-testid="runs-table">
      <span data-testid="runs-count">{runs.length}</span>
      {runs.map((r) => (
        <span key={r.id} data-testid="run-row">
          {r.id}
        </span>
      ))}
      <button onClick={onAction}>trigger-action</button>
    </div>
  ),
}));

vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: ({
    open,
    onClose,
    onIngested,
    onIngestComplete,
  }: {
    open: boolean;
    onClose: () => void;
    onIngested: () => void;
    onIngestComplete?: (s: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <div data-testid="sync-dialog">
        <button onClick={onClose}>close-sync</button>
        <button onClick={onIngested}>trigger-ingested</button>
        <button onClick={() => onIngestComplete?.({ started: 2, skipped: 1 })}>
          complete-ingest
        </button>
      </div>
    ) : null,
}));

import { DashboardPage } from "./DashboardPage.tsx";
import { useRuns } from "@/hooks/useRuns.ts";

const mockUseRuns = useRuns as unknown as ReturnType<typeof vi.fn>;

function makeRun(id: string, state: string): Run {
  return {
    id,
    linearIssueId: "iss",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "repo",
    branchName: null,
    prNumber: null,
    state,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 0,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
  };
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading indicator while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText("Loading runs...")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("shows the error message instead of the table when the fetch failed", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: "network down", refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText("network down")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("shows the runs table with per-category stat counts once loaded", () => {
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun("r1", "Implementing"),
        makeRun("r2", "AwaitingPlanApproval"),
        makeRun("r3", "AIBlocked"),
        makeRun("r4", "Done"),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByTestId("runs-count").textContent).toBe("4");
    expect(screen.getByText("Total")).toBeDefined();
    // Active=1, Awaiting=1, Blocked=1, Done=1
    const values = screen
      .getAllByText(/^[0-9]+$/)
      .map((el) => el.textContent);
    expect(values).toContain("1");
  });

  it("buckets a run with an unrecognized state under 'idle' in the stat counts", () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun("r1", "SomeUnknownState")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    // Total is 1, and none of Active/Awaiting/Blocked/Done should count it.
    expect(screen.getByTestId("runs-count").textContent).toBe("1");
    const zeros = screen.getAllByText("0");
    expect(zeros.length).toBe(4);
  });

  it("filters the runs table by category when a filter button is clicked", async () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun("r1", "Implementing"), makeRun("r2", "Done")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByTestId("runs-count").textContent).toBe("2");

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByTestId("runs-count").textContent).toBe("1");
    expect(screen.getByTestId("run-row").textContent).toBe("r2");

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("runs-count").textContent).toBe("2");
  });

  it("opens the sync dialog and calls refetch when the table requests an action", async () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch });
    render(<DashboardPage />);

    expect(screen.queryByTestId("sync-dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    await userEvent.click(screen.getByText("trigger-action"));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("closes the sync dialog via onClose and calls refetch via onIngested", async () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch });
    render(<DashboardPage />);
    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));

    await userEvent.click(screen.getByText("trigger-ingested"));
    expect(refetch).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByText("close-sync"));
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });

  it("shows the ingest summary banner after onIngestComplete and lets the user dismiss it", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    await userEvent.click(screen.getByText("complete-ingest"));

    expect(screen.getByText(/Started 2 runs/)).toBeDefined();
    expect(screen.getByText(/skipped 1/)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByText(/Started 2 runs/)).toBeNull();
  });

  it("auto-dismisses the ingest summary banner after the timeout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<DashboardPage />);
    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByText("complete-ingest"));

    expect(screen.getByText(/Started 2 runs/)).toBeDefined();
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText(/Started 2 runs/)).toBeNull();
    vi.useRealTimers();
  });
});
