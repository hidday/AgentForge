import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

const mockUseRuns = vi.fn();

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => mockUseRuns(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs }: { runs: Run[] }) => (
    <div data-testid="runs-table">
      {runs.map((r) => (
        <div key={r.id} data-testid="run-row">
          {r.id}:{r.state}
        </div>
      ))}
    </div>
  ),
}));

let syncDialogProps: Record<string, unknown> = {};
vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: (props: Record<string, unknown>) => {
    syncDialogProps = props;
    return props.open ? <div data-testid="linear-sync-dialog" /> : null;
  },
}));

vi.mock("@/components/IngestSummaryBanner.tsx", () => ({
  IngestSummaryBanner: ({
    started,
    skipped,
    onDismiss,
  }: {
    started: number;
    skipped: number;
    onDismiss: () => void;
  }) => (
    <div data-testid="ingest-banner" onClick={onDismiss}>
      Started {started}, skipped {skipped}
    </div>
  ),
}));

import { DashboardPage } from "./DashboardPage.tsx";

function makeRun(id: string, state: string): Run {
  return {
    id,
    linearIssueId: `issue-${id}`,
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "acme/widgets",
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

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    syncDialogProps = {};
  });

  it("shows the loading indicator when loading is true", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: true,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("Loading runs...")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("shows the error message when error is set", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "Failed to fetch",
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("Failed to fetch")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("renders all runs in RunsTable when filter is 'all'", () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun("r1", "Todo"), makeRun("r2", "Done")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getAllByTestId("run-row").length).toBe(2);
  });

  it("computes and displays correct stat counts per category", () => {
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun("r1", "Implementing"), // active
        makeRun("r2", "AwaitingPlanApproval"), // waiting
        makeRun("r3", "AIBlocked"), // blocked
        makeRun("r4", "Done"), // done
        makeRun("r5", "Todo"), // idle, counted only in Total
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);

    function statValueFor(label: string): string | null {
      const statsBar = document.querySelector(".grid-cols-5") as HTMLElement;
      const labelEl = within(statsBar).getByText(label);
      return labelEl.previousElementSibling?.textContent ?? null;
    }

    expect(statValueFor("Total")).toBe("5");
    expect(statValueFor("Active")).toBe("1");
    expect(statValueFor("Awaiting")).toBe("1");
    expect(statValueFor("Blocked")).toBe("1");
    expect(statValueFor("Done")).toBe("1");
  });

  it("falls back to the 'idle' category for a run whose state isn't in the category map", () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun("r1", "SomeUnmappedState")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);

    function statValueFor(label: string): string | null {
      const statsBar = document.querySelector(".grid-cols-5") as HTMLElement;
      const labelEl = within(statsBar).getByText(label);
      return labelEl.previousElementSibling?.textContent ?? null;
    }

    expect(statValueFor("Total")).toBe("1");
    expect(statValueFor("Active")).toBe("0");
    expect(statValueFor("Awaiting")).toBe("0");
    expect(statValueFor("Blocked")).toBe("0");
    expect(statValueFor("Done")).toBe("0");
  });

  it("filters runs to only the Active category when the Active filter is clicked", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun("r1", "Implementing"),
        makeRun("r2", "AwaitingPlanApproval"),
        makeRun("r3", "Done"),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getAllByTestId("run-row").length).toBe(3);

    await user.click(screen.getByRole("button", { name: "Active" }));
    const rows = screen.getAllByTestId("run-row");
    expect(rows.length).toBe(1);
    expect(rows[0]!.textContent).toBe("r1:Implementing");
  });

  it("filters runs to the Blocked category", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [makeRun("r1", "AIBlocked"), makeRun("r2", "Done")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    await user.click(screen.getByRole("button", { name: "Blocked" }));
    const rows = screen.getAllByTestId("run-row");
    expect(rows.length).toBe(1);
    expect(rows[0]!.textContent).toBe("r1:AIBlocked");
  });

  it("filters back to 'all' when the All filter is clicked again", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [makeRun("r1", "AIBlocked"), makeRun("r2", "Done")],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    await user.click(screen.getByRole("button", { name: "Blocked" }));
    expect(screen.getAllByTestId("run-row").length).toBe(1);
    await user.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getAllByTestId("run-row").length).toBe(2);
  });

  it("opens the LinearSyncDialog when 'Sync from Linear' is clicked", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.queryByTestId("linear-sync-dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Sync from Linear/i }));
    expect(screen.getByTestId("linear-sync-dialog")).toBeDefined();
  });

  it("shows the ingest summary banner after onIngestComplete fires, and it auto-dismisses", async () => {
    vi.useFakeTimers();
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch,
    });
    render(<DashboardPage />);

    act(() => {
      (syncDialogProps.onIngestComplete as (s: { started: number; skipped: number }) => void)({
        started: 3,
        skipped: 1,
      });
    });

    expect(screen.getByText("Started 3, skipped 1")).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByTestId("ingest-banner")).toBeNull();
    vi.useRealTimers();
  });

  it("dismisses the ingest summary banner immediately when onDismiss is invoked", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);

    act(() => {
      (syncDialogProps.onIngestComplete as (s: { started: number; skipped: number }) => void)({
        started: 2,
        skipped: 0,
      });
    });
    const banner = screen.getByTestId("ingest-banner");
    act(() => {
      banner.click();
    });
    expect(screen.queryByTestId("ingest-banner")).toBeNull();
  });

  it("calls refetch when RunsTable's onAction fires via LinearSyncDialog's onIngested", () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch,
    });
    render(<DashboardPage />);
    act(() => {
      (syncDialogProps.onIngested as () => void)();
    });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("closes the LinearSyncDialog via onClose", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    await user.click(screen.getByRole("button", { name: /Sync from Linear/i }));
    expect(screen.getByTestId("linear-sync-dialog")).toBeDefined();
    act(() => {
      (syncDialogProps.onClose as () => void)();
    });
    expect(screen.queryByTestId("linear-sync-dialog")).toBeNull();
  });
});
