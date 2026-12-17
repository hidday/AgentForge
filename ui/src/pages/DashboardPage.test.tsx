import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

const mockUseRuns = vi.fn();
vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => mockUseRuns(),
}));

const mockRunsTable = vi.fn((_props: { runs: Run[]; onAction?: () => void }) => (
  <div data-testid="runs-table">{_props.runs.length}</div>
));
vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: (props: { runs: Run[]; onAction?: () => void }) => mockRunsTable(props),
}));

const mockLinearSyncDialog = vi.fn();
vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: (props: {
    open: boolean;
    onClose: () => void;
    onIngested: () => void;
    onIngestComplete?: (s: { started: number; skipped: number }) => void;
  }) => {
    mockLinearSyncDialog(props);
    return props.open ? <div data-testid="sync-dialog" /> : null;
  },
}));

const mockIngestSummaryBanner = vi.fn();
vi.mock("@/components/IngestSummaryBanner.tsx", () => ({
  IngestSummaryBanner: (props: { started: number; skipped: number; onDismiss: () => void }) => {
    mockIngestSummaryBanner(props);
    return (
      <div data-testid="ingest-banner">
        Started {props.started}, skipped {props.skipped}
        <button onClick={props.onDismiss}>dismiss</button>
      </div>
    );
  },
}));

import { DashboardPage } from "./DashboardPage.tsx";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "r1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "acme/repo",
    branchName: null,
    prNumber: null,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("DashboardPage – loading/error/data states", () => {
  it("shows a loading indicator while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText(/Loading runs/)).toBeDefined();
  });

  it("shows the error message when the hook reports an error", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: "network down", refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText("network down")).toBeDefined();
  });

  it("renders the RunsTable with all runs when loaded successfully", () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun({ id: "r1" }), makeRun({ id: "r2" })],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(mockRunsTable).toHaveBeenCalled();
    expect(mockRunsTable.mock.calls[0]![0].runs).toHaveLength(2);
  });
});

describe("DashboardPage – stats bar", () => {
  it("computes per-category counts from the run states", () => {
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun({ id: "r1", state: "Implementing" }), // active
        makeRun({ id: "r2", state: "AwaitingPlanApproval" }), // waiting
        makeRun({ id: "r3", state: "AIBlocked" }), // blocked
        makeRun({ id: "r4", state: "Done" }), // done
        makeRun({ id: "r5", state: "Planning" }), // active
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const { container } = render(<DashboardPage />);

    const statCards = container.querySelectorAll(".grid.grid-cols-5 > div");
    const stats = Array.from(statCards).map((card) => ({
      value: card.firstElementChild!.textContent,
      label: card.lastElementChild!.textContent,
    }));

    expect(stats).toEqual([
      { value: "5", label: "Total" },
      { value: "2", label: "Active" },
      { value: "1", label: "Awaiting" },
      { value: "1", label: "Blocked" },
      { value: "1", label: "Done" },
    ]);
  });

  it("buckets a run with an unrecognized state under the idle category (not shown in the stats bar)", () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun({ id: "r1", state: "SomeUnknownState" })],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const { container } = render(<DashboardPage />);

    const statCards = container.querySelectorAll(".grid.grid-cols-5 > div");
    const total = statCards[0]!.firstElementChild!.textContent;
    expect(total).toBe("1");
    // None of the four named categories (Active/Awaiting/Blocked/Done) claim it.
    for (const card of Array.from(statCards).slice(1)) {
      expect(card.firstElementChild!.textContent).toBe("0");
    }
  });
});

describe("DashboardPage – filtering", () => {
  it("defaults to showing all runs and passes the full list to RunsTable", () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun({ id: "r1", state: "Done" }), makeRun({ id: "r2", state: "Implementing" })],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(mockRunsTable.mock.calls[0]![0].runs).toHaveLength(2);
  });

  it("filters the run list down to the selected category when a filter is clicked", async () => {
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun({ id: "r1", state: "Done" }),
        makeRun({ id: "r2", state: "Implementing" }),
        makeRun({ id: "r3", state: "AIBlocked" }),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);

    await userEvent.click(screen.getByRole("button", { name: "Blocked" }));

    const lastCallRuns = mockRunsTable.mock.calls.at(-1)![0].runs;
    expect(lastCallRuns).toHaveLength(1);
    expect(lastCallRuns[0].id).toBe("r3");
  });
});

describe("DashboardPage – Linear sync dialog + ingest banner", () => {
  it("opens the sync dialog when 'Sync from Linear' is clicked", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    expect(screen.queryByTestId("sync-dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();
  });

  it("shows the ingest summary banner once onIngestComplete fires, and auto-dismisses it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch });
    render(<DashboardPage />);

    const dialogProps = mockLinearSyncDialog.mock.calls.at(-1)![0];
    act(() => {
      dialogProps.onIngestComplete({ started: 3, skipped: 1 });
    });

    expect(screen.getByTestId("ingest-banner")).toBeDefined();
    expect(screen.getByText(/Started 3, skipped 1/)).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(screen.queryByTestId("ingest-banner")).toBeNull();
  });

  it("dismisses the ingest banner immediately when its dismiss button is clicked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    const dialogProps = mockLinearSyncDialog.mock.calls.at(-1)![0];
    act(() => {
      dialogProps.onIngestComplete({ started: 1, skipped: 0 });
    });
    expect(screen.getByTestId("ingest-banner")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "dismiss" }));
    expect(screen.queryByTestId("ingest-banner")).toBeNull();
  });

  it("closes the sync dialog when its onClose fires", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    const dialogProps = mockLinearSyncDialog.mock.calls.at(-1)![0];
    act(() => {
      dialogProps.onClose();
    });
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });

  it("calls refetch via onIngested from the sync dialog", () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch });
    render(<DashboardPage />);

    const dialogProps = mockLinearSyncDialog.mock.calls.at(-1)![0];
    act(() => {
      dialogProps.onIngested();
    });
    expect(refetch).toHaveBeenCalledOnce();
  });
});
