import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

const useRunsMock = vi.fn();
vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => useRunsMock(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs }: { runs: Run[] }) => (
    <div data-testid="runs-table">{runs.map((r) => r.id).join(",")}</div>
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
    onIngestComplete: (s: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <div data-testid="sync-dialog">
        <button onClick={onClose}>close-dialog</button>
        <button onClick={() => onIngestComplete({ started: 3, skipped: 1 })}>
          complete-ingest
        </button>
      </div>
    ) : null,
}));

import { DashboardPage } from "./DashboardPage.tsx";

function makeRun(overrides: Partial<Run>): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: null,
    prNumber: null,
    state: "Todo",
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
    ...overrides,
  };
}

describe("DashboardPage", () => {
  beforeEach(() => {
    useRunsMock.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a loading indicator while runs are loading", () => {
    useRunsMock.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText("Loading runs...")).toBeDefined();
  });

  it("shows an error message when the runs fetch fails", () => {
    useRunsMock.mockReturnValue({
      runs: [],
      loading: false,
      error: "Failed to fetch runs",
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("Failed to fetch runs")).toBeDefined();
  });

  it("renders the runs table when loaded successfully", () => {
    useRunsMock.mockReturnValue({
      runs: [makeRun({ id: "run-1" })],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByTestId("runs-table").textContent).toBe("run-1");
  });

  it("computes stat counts per state category", () => {
    useRunsMock.mockReturnValue({
      runs: [
        makeRun({ id: "r1", state: "Todo" }),
        makeRun({ id: "r2", state: "Planning" }),
        makeRun({ id: "r3", state: "AwaitingPlanApproval" }),
        makeRun({ id: "r4", state: "AIBlocked" }),
        makeRun({ id: "r5", state: "Done" }),
        makeRun({ id: "r6", state: "SomeUnmappedState" }),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("6")).toBeDefined(); // Total (includes the unmapped-state run)
    const statValues = ["1", "1", "1", "1"];
    for (const v of statValues) {
      expect(screen.getAllByText(v).length).toBeGreaterThan(0);
    }
  });

  it("filters the visible runs by category when a filter button is clicked", async () => {
    useRunsMock.mockReturnValue({
      runs: [
        makeRun({ id: "r1", state: "Todo" }),
        makeRun({ id: "r2", state: "Done" }),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByTestId("runs-table").textContent).toBe("r1,r2");

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("r2");

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("r1,r2");
  });

  it("opens the Linear sync dialog when 'Sync from Linear' is clicked and closes it", async () => {
    render(<DashboardPage />);
    expect(screen.queryByTestId("sync-dialog")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    await userEvent.click(screen.getByText("close-dialog"));
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });

  it("shows the ingest summary banner after a completed ingest and lets it be dismissed", async () => {
    render(<DashboardPage />);
    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    await userEvent.click(screen.getByText("complete-ingest"));

    expect(screen.getByText(/Started 3 runs/)).toBeDefined();
    expect(screen.getByText(/skipped 1/)).toBeDefined();

    await userEvent.click(screen.getByLabelText("Dismiss"));
    expect(screen.queryByText(/Started 3 runs/)).toBeNull();
  });

  it("auto-dismisses the ingest summary banner after the timeout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<DashboardPage />);

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByText("complete-ingest"));
    expect(screen.getByText(/Started 3 runs/)).toBeDefined();

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByText(/Started 3 runs/)).toBeNull();
  });
});
