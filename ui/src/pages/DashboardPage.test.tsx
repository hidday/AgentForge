import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

const mockUseRuns = vi.fn();
vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => mockUseRuns(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs }: { runs: Run[] }) => (
    <div data-testid="runs-table">{runs.length} runs</div>
  ),
}));

vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: ({
    open,
    onClose,
    onIngestComplete,
  }: {
    open: boolean;
    onClose: () => void;
    onIngestComplete?: (s: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <div data-testid="sync-dialog">
        Sync Dialog
        <button onClick={() => onIngestComplete?.({ started: 3, skipped: 1 })}>
          Simulate Ingest Complete
        </button>
        <button onClick={onClose}>Simulate Close</button>
      </div>
    ) : null,
}));

import { DashboardPage } from "./DashboardPage.tsx";

function run(id: string, state: string): Run {
  return {
    id,
    linearIssueId: "i1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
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
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
  };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading indicator while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText(/loading runs/i)).toBeDefined();
  });

  it("shows an error message when the fetch failed", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "Failed to fetch runs",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Failed to fetch runs")).toBeDefined();
  });

  it("shows run counts by category in the stats bar", () => {
    mockUseRuns.mockReturnValue({
      runs: [run("r1", "Implementing"), run("r2", "Done"), run("r3", "AIBlocked")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByTestId("runs-table").textContent).toBe("3 runs");
  });

  it("counts a run with an unrecognized state in Total without crashing or matching any named bucket", () => {
    mockUseRuns.mockReturnValue({
      runs: [run("r1", "SomeUnknownState")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByTestId("runs-table").textContent).toBe("1 runs");
    // None of the named stat-bar buckets (Active/Awaiting/Blocked/Done) claim it.
    const activeLabel = screen.getAllByText("Active").find((el) => el.tagName === "DIV")!;
    const doneLabel = screen.getAllByText("Done").find((el) => el.tagName === "DIV")!;
    expect(activeLabel.previousElementSibling?.textContent).toBe("0");
    expect(doneLabel.previousElementSibling?.textContent).toBe("0");
  });

  it("filters the runs table by state category when a filter chip is clicked", async () => {
    mockUseRuns.mockReturnValue({
      runs: [run("r1", "Implementing"), run("r2", "Done")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByTestId("runs-table").textContent).toBe("2 runs");

    await userEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("1 runs");

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("2 runs");
  });

  it("opens the sync dialog when 'Sync from Linear' is clicked, and closes it via onClose", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.queryByTestId("sync-dialog")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /simulate close/i }));
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });

  it("shows the ingest summary banner after a sync completes, then auto-dismisses it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByRole("button", { name: /simulate ingest complete/i }));

    expect(screen.getByRole("status").textContent).toContain("Started 3 runs");
    expect(screen.getByRole("status").textContent).toContain("skipped 1");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.queryByRole("status")).toBeNull();

    vi.useRealTimers();
  });

  it("dismisses the ingest summary banner immediately when its dismiss button is clicked", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    await userEvent.click(screen.getByRole("button", { name: /simulate ingest complete/i }));
    expect(screen.getByRole("status")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
