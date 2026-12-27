import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DashboardPage } from "./DashboardPage.tsx";
import { useRuns } from "@/hooks/useRuns.ts";
import type { Run } from "@/api/client.ts";

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: vi.fn(),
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
    onIngestComplete: (summary: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <div data-testid="linear-sync-dialog">
        <button onClick={onClose}>Close dialog</button>
        <button onClick={onIngested}>Simulate ingested</button>
        <button onClick={() => onIngestComplete({ started: 2, skipped: 1 })}>
          Simulate ingest complete
        </button>
      </div>
    ) : null,
}));

const mockUseRuns = useRuns as unknown as ReturnType<typeof vi.fn>;

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-100",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the login bug",
    linearIssueUrl: null,
    repo: "acme/webapp",
    branchName: null,
    prNumber: null,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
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

  it("shows a loading indicator while runs are being fetched", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: true,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText(/loading runs/i)).toBeDefined();
    expect(screen.queryByText(/no runs found/i)).toBeNull();
  });

  it("renders the runs table and stats once loaded", () => {
    const runs = [
      makeRun({ id: "run-1", state: "Implementing", linearIssueTitle: "Fix the login bug" }),
      makeRun({ id: "run-2", state: "ReadyForHumanReview", linearIssueTitle: "Add dark mode" }),
      makeRun({ id: "run-3", state: "AIBlocked", linearIssueTitle: "Refactor billing" }),
      makeRun({ id: "run-4", state: "Done", linearIssueTitle: "Ship release notes" }),
    ];
    mockUseRuns.mockReturnValue({
      runs,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText("Fix the login bug")).toBeDefined();
    expect(screen.getByText("Add dark mode")).toBeDefined();
    expect(screen.getByText("Refactor billing")).toBeDefined();
    expect(screen.getByText("Ship release notes")).toBeDefined();

    // Stats bar: Total should equal number of runs, and per-category counts
    // should reflect the STATE_CATEGORY_MAP buckets used by the page.
    expect(screen.getByText("4")).toBeDefined(); // Total
    const activeCounts = screen.getAllByText("1");
    expect(activeCounts.length).toBeGreaterThan(0); // Active/Blocked/Done each = 1
  });

  it("buckets a run with an unrecognized state under the Total count without crashing", () => {
    const runs = [
      makeRun({ id: "run-1", state: "SomeUnknownState", linearIssueTitle: "Mystery run" }),
    ];
    mockUseRuns.mockReturnValue({
      runs,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText("Mystery run")).toBeDefined();
    expect(screen.getByText("1")).toBeDefined(); // Total
    expect(screen.getAllByText("0").length).toBe(4); // Active/Awaiting/Blocked/Done
  });

  it("shows the empty state when there are no runs", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText(/no runs found/i)).toBeDefined();
  });

  it("shows an error message when the hook reports an error", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "Failed to fetch runs",
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText("Failed to fetch runs")).toBeDefined();
    expect(screen.queryByText(/no runs found/i)).toBeNull();
  });

  it("filters runs by state category when a filter button is clicked", async () => {
    const user = userEvent.setup();
    const runs = [
      makeRun({ id: "run-1", state: "Implementing", linearIssueTitle: "Active task" }),
      makeRun({ id: "run-2", state: "Done", linearIssueTitle: "Finished task" }),
    ];
    mockUseRuns.mockReturnValue({
      runs,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.getByText("Active task")).toBeDefined();
    expect(screen.getByText("Finished task")).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByText("Active task")).toBeNull();
    expect(screen.getByText("Finished task")).toBeDefined();
  });

  it("opens the Linear sync dialog when the sync button is clicked", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    expect(screen.queryByTestId("linear-sync-dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));

    expect(screen.getByTestId("linear-sync-dialog")).toBeDefined();
  });

  it("closes the Linear sync dialog when it reports onClose", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("linear-sync-dialog")).toBeDefined();

    await user.click(screen.getByRole("button", { name: /close dialog/i }));

    expect(screen.queryByTestId("linear-sync-dialog")).toBeNull();
  });

  it("dismisses the ingest summary banner when its dismiss button is clicked", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByRole("button", { name: /simulate ingest complete/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toBeDefined();
    });

    await user.click(screen.getByRole("button", { name: /dismiss/i }));

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the ingest summary banner after a successful ingest", async () => {
    const user = userEvent.setup();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByRole("button", { name: /simulate ingest complete/i }));

    await waitFor(() => {
      expect(screen.getByRole("status").textContent).toContain("Started 2 runs");
      expect(screen.getByRole("status").textContent).toContain("skipped 1");
    });
  });

  it("calls refetch when the dialog reports runs were ingested", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch,
    });

    renderPage();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByRole("button", { name: /simulate ingested/i }));

    expect(refetch).toHaveBeenCalledOnce();
  });

  it("dismisses the ingest summary banner automatically after a delay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    renderPage();

    await user.click(screen.getByRole("button", { name: /sync from linear/i }));
    await user.click(screen.getByRole("button", { name: /simulate ingest complete/i }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toBeDefined();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(screen.queryByRole("status")).toBeNull();

    vi.useRealTimers();
  });
});
