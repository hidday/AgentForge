import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: vi.fn(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs, onAction }: { runs: Run[]; onAction?: () => void }) => (
    <div data-testid="runs-table">
      <span data-testid="runs-table-ids">{runs.map((r) => r.id).join(",")}</span>
      <button onClick={onAction}>table-action</button>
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
    onIngestComplete: (s: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <div data-testid="sync-dialog">
        <button onClick={onClose}>close-dialog</button>
        <button onClick={onIngested}>ingested</button>
        <button onClick={() => onIngestComplete({ started: 2, skipped: 1 })}>
          complete-ingest
        </button>
      </div>
    ) : null,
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
    <div data-testid="ingest-banner">
      {started}/{skipped}
      <button onClick={onDismiss}>dismiss-banner</button>
    </div>
  ),
}));

import { useRuns } from "@/hooks/useRuns.ts";
import { DashboardPage } from "./DashboardPage";

const mockUseRuns = useRuns as unknown as ReturnType<typeof vi.fn>;

function makeRun(id: string, state: string): Run {
  return {
    id,
    linearIssueId: `issue-${id}`,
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
    latestArtifactVersion: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows a loading indicator while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText(/loading runs/i)).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("shows the error message instead of the table when the fetch failed", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "Could not reach server",
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("Could not reach server")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("renders the RunsTable with all runs when filter is 'all'", () => {
    const runs = [makeRun("1", "Planning"), makeRun("2", "Done")];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByTestId("runs-table-ids").textContent).toBe("1,2");
  });

  it("computes per-category stats from the runs list", () => {
    const runs = [
      makeRun("1", "Planning"), // active
      makeRun("2", "Implementing"), // active
      makeRun("3", "AwaitingPlanApproval"), // waiting
      makeRun("4", "Done"), // done
      makeRun("5", "AIBlocked"), // blocked
      makeRun("6", "Todo"), // idle (not shown as its own stat, but counted in Total)
    ];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    const { container } = render(<DashboardPage />);
    const statsBar = container.querySelector(".grid-cols-5") as HTMLElement;
    const getStat = (label: string) =>
      Array.from(statsBar.children).find((el) => el.textContent?.endsWith(label));

    expect(getStat("Total")?.firstChild?.textContent).toBe("6");
    expect(getStat("Active")?.firstChild?.textContent).toBe("2");
    expect(getStat("Awaiting")?.firstChild?.textContent).toBe("1");
    expect(getStat("Blocked")?.firstChild?.textContent).toBe("1");
    expect(getStat("Done")?.firstChild?.textContent).toBe("1");
  });

  it("filters the runs passed to RunsTable when a category filter is clicked", async () => {
    const runs = [
      makeRun("1", "Planning"), // active
      makeRun("2", "Done"), // done
      makeRun("3", "Implementing"), // active
    ];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    expect(screen.getByTestId("runs-table-ids").textContent).toBe("1,2,3");

    await userEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByTestId("runs-table-ids").textContent).toBe("1,3");

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByTestId("runs-table-ids").textContent).toBe("2");

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("runs-table-ids").textContent).toBe("1,2,3");
  });

  it("treats a run with an unrecognized state as idle for filtering purposes", async () => {
    const runs = [makeRun("1", "SomeNewState")];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    // no "Idle" filter button exists, but it must not match any known category
    await userEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByTestId("runs-table-ids").textContent).toBe("");
  });

  it("opens the LinearSyncDialog when 'Sync from Linear' is clicked, and closes it", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    expect(screen.queryByTestId("sync-dialog")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    await userEvent.click(screen.getByText("close-dialog"));
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });

  it("calls refetch when the sync dialog reports ingested issues", async () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch });
    render(<DashboardPage />);

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    await userEvent.click(screen.getByText("ingested"));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("calls refetch when RunsTable reports an action", async () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({
      runs: [makeRun("1", "Planning")],
      loading: false,
      error: null,
      refetch,
    });
    render(<DashboardPage />);

    await userEvent.click(screen.getByText("table-action"));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("shows the ingest summary banner after a completed ingest and auto-dismisses it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByText("complete-ingest"));

    expect(screen.getByTestId("ingest-banner").textContent).toContain("2/1");

    await vi.advanceTimersByTimeAsync(5000);
    await waitFor(() => expect(screen.queryByTestId("ingest-banner")).toBeNull());
  });

  it("dismisses the ingest summary banner immediately when its dismiss button is clicked", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByText("complete-ingest"));
    expect(screen.getByTestId("ingest-banner")).toBeDefined();

    await user.click(screen.getByText("dismiss-banner"));
    expect(screen.queryByTestId("ingest-banner")).toBeNull();
  });
});
