import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Run } from "@/api/client.ts";

const { mockUseRuns, mockRefetch } = vi.hoisted(() => ({
  mockUseRuns: vi.fn(),
  mockRefetch: vi.fn(),
}));

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => mockUseRuns(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs, onAction }: { runs: Run[]; onAction: () => void }) => (
    <div data-testid="runs-table">
      <span data-testid="runs-count">{runs.length}</span>
      {runs.map((r) => (
        <span key={r.id} data-testid="run-row">
          {r.id}:{r.state}
        </span>
      ))}
      <button onClick={onAction}>runs-table-action</button>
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
  }) => (
    <div data-testid="linear-sync-dialog" data-open={open ? "true" : "false"}>
      <button onClick={onClose}>close-dialog</button>
      <button onClick={onIngested}>ingested</button>
      <button onClick={() => onIngestComplete({ started: 3, skipped: 2 })}>
        complete-ingest
      </button>
    </div>
  ),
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
    <div data-testid="ingest-summary-banner">
      <span data-testid="banner-started">{started}</span>
      <span data-testid="banner-skipped">{skipped}</span>
      <button onClick={onDismiss}>dismiss-banner</button>
    </div>
  ),
}));

import { DashboardPage } from "./DashboardPage.tsx";

/** Reads the stats bar's {label -> value} map from the rendered container. */
function readStats(container: HTMLElement): Record<string, string> {
  const labels = container.querySelectorAll(".text-xs.text-text-muted.mt-0\\.5");
  const result: Record<string, string> = {};
  labels.forEach((label) => {
    const value = label.previousElementSibling;
    result[label.textContent ?? ""] = value?.textContent ?? "";
  });
  return result;
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the bug",
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: null,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: mockRefetch,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the loading indicator and no table while loading", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: true,
      error: null,
      refetch: mockRefetch,
    });

    render(<DashboardPage />);

    expect(screen.getByText(/loading runs/i)).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
  });

  it("shows the error message and no table when the hook surfaces an error", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "Network failure",
      refetch: mockRefetch,
    });

    render(<DashboardPage />);

    expect(screen.getByText("Network failure")).toBeDefined();
    expect(screen.queryByTestId("runs-table")).toBeNull();
    expect(screen.queryByText(/loading runs/i)).toBeNull();
  });

  it("renders the RunsTable with all runs and correct stat counts when 'all' filter is active", () => {
    const runs = [
      makeRun({ id: "r1", state: "Implementing" }), // active
      makeRun({ id: "r2", state: "AwaitingPlanApproval" }), // waiting
      makeRun({ id: "r3", state: "AIBlocked" }), // blocked
      makeRun({ id: "r4", state: "Done" }), // done
      makeRun({ id: "r5", state: "Todo" }), // idle (not in any stat column except Total)
    ];
    mockUseRuns.mockReturnValue({
      runs,
      loading: false,
      error: null,
      refetch: mockRefetch,
    });

    const { container } = render(<DashboardPage />);

    expect(screen.getByTestId("runs-count").textContent).toBe("5");
    // Stats bar: Total/Active/Awaiting/Blocked/Done
    const stats = readStats(container);
    expect(stats["Total"]).toBe("5");
    expect(stats["Active"]).toBe("1");
    expect(stats["Awaiting"]).toBe("1");
    expect(stats["Blocked"]).toBe("1");
    expect(stats["Done"]).toBe("1");
  });

  it("filters runs passed to RunsTable when a filter button is clicked", async () => {
    const runs = [
      makeRun({ id: "r1", state: "Implementing" }), // active
      makeRun({ id: "r2", state: "AwaitingPlanApproval" }), // waiting
      makeRun({ id: "r3", state: "Done" }), // done
    ];
    mockUseRuns.mockReturnValue({
      runs,
      loading: false,
      error: null,
      refetch: mockRefetch,
    });

    render(<DashboardPage />);

    expect(screen.getByTestId("runs-count").textContent).toBe("3");

    await userEvent.click(screen.getByRole("button", { name: "Active" }));

    expect(screen.getByTestId("runs-count").textContent).toBe("1");
    expect(screen.getByTestId("run-row").textContent).toBe("r1:Implementing");
  });

  it("falls back to 'idle' bucket for an unrecognized state when counting", () => {
    const runs = [makeRun({ id: "r1", state: "SomeUnknownState" })];
    mockUseRuns.mockReturnValue({
      runs,
      loading: false,
      error: null,
      refetch: mockRefetch,
    });

    const { container } = render(<DashboardPage />);

    // None of the known buckets should count this run.
    const stats = readStats(container);
    expect(stats["Active"]).toBe("0");
    expect(stats["Awaiting"]).toBe("0");
    expect(stats["Blocked"]).toBe("0");
    expect(stats["Done"]).toBe("0");
    expect(stats["Total"]).toBe("1");
  });

  it("calls refetch when RunsTable invokes its onAction callback", async () => {
    mockUseRuns.mockReturnValue({
      runs: [makeRun()],
      loading: false,
      error: null,
      refetch: mockRefetch,
    });

    render(<DashboardPage />);

    await userEvent.click(screen.getByText("runs-table-action"));

    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("opens the LinearSyncDialog when 'Sync from Linear' is clicked and closes it via onClose", async () => {
    render(<DashboardPage />);

    expect(screen.getByTestId("linear-sync-dialog").dataset.open).toBe("false");

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("linear-sync-dialog").dataset.open).toBe("true");

    await userEvent.click(screen.getByText("close-dialog"));
    expect(screen.getByTestId("linear-sync-dialog").dataset.open).toBe("false");
  });

  it("calls refetch when LinearSyncDialog invokes onIngested", async () => {
    render(<DashboardPage />);

    await userEvent.click(screen.getByText("ingested"));

    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  it("shows the ingest summary banner with the right counts after onIngestComplete, and dismisses on click", async () => {
    render(<DashboardPage />);

    await userEvent.click(screen.getByText("complete-ingest"));

    expect(screen.getByTestId("banner-started").textContent).toBe("3");
    expect(screen.getByTestId("banner-skipped").textContent).toBe("2");

    await userEvent.click(screen.getByText("dismiss-banner"));

    expect(screen.queryByTestId("ingest-summary-banner")).toBeNull();
  });

  it("auto-dismisses the ingest summary banner after the timeout elapses", () => {
    vi.useFakeTimers();

    render(<DashboardPage />);

    act(() => {
      fireEvent.click(screen.getByText("complete-ingest"));
    });
    expect(screen.getByTestId("ingest-summary-banner")).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByTestId("ingest-summary-banner")).toBeNull();
  });

  it("does not render the ingest summary banner before any ingest completes", () => {
    render(<DashboardPage />);
    expect(screen.queryByTestId("ingest-summary-banner")).toBeNull();
  });
});
