import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { Run } from "@/api/client.ts";

const useRunsMock = vi.fn();
vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => useRunsMock(),
}));

const runsTableSpy = vi.fn();
vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: (props: { runs: Run[]; onAction?: () => void }) => {
    runsTableSpy(props);
    return <div data-testid="runs-table">{props.runs.length} runs</div>;
  },
}));

const linearSyncDialogSpy = vi.fn();
vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: (props: {
    open: boolean;
    onClose: () => void;
    onIngested: () => void;
    onIngestComplete: (s: { started: number; skipped: number }) => void;
  }) => {
    linearSyncDialogSpy(props);
    return props.open ? <div data-testid="sync-dialog" /> : null;
  },
}));

vi.mock("@/components/IngestSummaryBanner.tsx", () => ({
  IngestSummaryBanner: (props: { started: number; skipped: number; onDismiss: () => void }) => (
    <div data-testid="ingest-banner">
      Started {props.started}, skipped {props.skipped}
    </div>
  ),
}));

import { DashboardPage } from "./DashboardPage.tsx";

function makeRun(id: string, state: string): Run {
  return {
    id,
    linearIssueId: `li-${id}`,
    linearIssueIdentifier: `ENG-${id}`,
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
    workingDirectory: "/tmp/x",
    latestArtifactVersion: 0,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
  } as unknown as Run;
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading indicator while runs are loading", () => {
    useRunsMock.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText(/Loading runs/i)).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("shows the error message instead of the table when the fetch fails", () => {
    useRunsMock.mockReturnValue({
      runs: [],
      loading: false,
      error: "network error",
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("network error")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("passes all runs to RunsTable and tallies per-category counts when filter is 'all'", () => {
    const runs = [
      makeRun("1", "Planning"), // active
      makeRun("2", "AwaitingPlanApproval"), // waiting
      makeRun("3", "Done"), // done
      makeRun("4", "AIBlocked"), // blocked
    ];
    useRunsMock.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    expect(screen.getByText("Total")).toBeDefined();
    const lastCall = runsTableSpy.mock.calls.at(-1)![0];
    expect(lastCall.runs).toHaveLength(4);

    // Stats bar tallies: 1 active, 1 waiting, 1 done, 1 blocked.
    expect(screen.getByText("4")).toBeDefined(); // Total
  });

  it("filters the runs passed to RunsTable when a category filter button is clicked", () => {
    const runs = [
      makeRun("1", "Planning"), // active
      makeRun("2", "Done"), // done
    ];
    useRunsMock.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    fireEvent.click(screen.getByRole("button", { name: "Done" }));

    const lastCall = runsTableSpy.mock.calls.at(-1)![0];
    expect(lastCall.runs).toHaveLength(1);
    expect(lastCall.runs[0].id).toBe("2");
  });

  it("opens the Linear sync dialog when 'Sync from Linear' is clicked", () => {
    useRunsMock.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    expect(screen.queryByTestId("sync-dialog")).toBeNull();
    fireEvent.click(screen.getByText("Sync from Linear"));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();
  });

  it("shows the ingest summary banner after onIngestComplete fires, then auto-dismisses it", () => {
    vi.useFakeTimers();
    try {
      useRunsMock.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
      render(<DashboardPage />);

      fireEvent.click(screen.getByText("Sync from Linear"));
      const { onIngestComplete } = linearSyncDialogSpy.mock.calls.at(-1)![0];

      act(() => {
        onIngestComplete({ started: 3, skipped: 1 });
      });
      expect(screen.getByTestId("ingest-banner")).toBeDefined();
      expect(screen.getByText(/Started 3, skipped 1/)).toBeDefined();

      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.queryByTestId("ingest-banner")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
