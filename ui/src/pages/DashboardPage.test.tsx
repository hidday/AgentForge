import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DashboardPage } from "./DashboardPage.tsx";
import type { Run } from "@/api/client.ts";
import type { DashboardEvent } from "@/hooks/useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
    fetchPendingIssues: vi.fn(),
    ingestIssues: vi.fn(),
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveReview: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
  },
}));

// Both useRuns and LinearSyncDialog register their own useSSE listener, so we
// track every registered callback (as a real EventSource would deliver the
// same message to each independent listener) rather than a single slot.
let sseCallbacks: Array<(event: DashboardEvent) => void> = [];
function fireSSE(event: DashboardEvent) {
  sseCallbacks.forEach((cb) => cb(event));
}
vi.mock("@/hooks/useSSE.ts", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useSSE.ts")>("@/hooks/useSSE.ts");
  return {
    ...actual,
    useSSE: (cb: (event: DashboardEvent) => void) => {
      sseCallbacks.push(cb);
    },
  };
});

import { api } from "@/api/client.ts";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the bug",
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: null,
    prNumber: null,
    state: "Planning",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wd",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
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
    sseCallbacks = [];
  });

  it("shows a loading indicator while runs are being fetched", () => {
    mockApi.getRuns.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Loading runs...")).toBeDefined();
  });

  it("shows an error message when fetching runs fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));
    renderPage();
    await waitFor(() => expect(screen.getByText("network down")).toBeDefined());
  });

  it("renders the runs table and stat counts once loaded", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        makeRun({ id: "r1", state: "Planning" }),
        makeRun({ id: "r2", state: "Done", linearIssueTitle: "Ship it" }),
      ],
    });
    renderPage();

    await waitFor(() => expect(screen.getByText("Fix the bug")).toBeDefined());
    expect(screen.getByText("Ship it")).toBeDefined();
    // Total stat should read 2
    const total = screen.getByText("Total").previousSibling as HTMLElement;
    expect(total.textContent).toBe("2");
  });

  it("filters runs by state category when a filter button is clicked", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        makeRun({ id: "r1", state: "Planning" }),
        makeRun({ id: "r2", state: "Done", linearIssueTitle: "Ship it" }),
      ],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Fix the bug")).toBeDefined());

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("Fix the bug")).toBeNull();
    expect(screen.getByText("Ship it")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Fix the bug")).toBeDefined();
  });

  it("opens the Linear sync dialog when 'Sync from Linear' is clicked", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [] });
    renderPage();
    await waitFor(() => expect(screen.getByText("No runs found")).toBeDefined());

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    await waitFor(() => expect(mockApi.fetchPendingIssues).toHaveBeenCalled());
  });

  it("shows and auto-dismisses the ingest summary banner after a sync completes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    mockApi.fetchPendingIssues.mockResolvedValue({
      issues: [{ id: "i1", title: "Issue one", description: "", state: "Todo", labels: [], priority: 2 }],
    });
    mockApi.ingestIssues.mockResolvedValue({ ok: true, started: ["i1"], skipped: [] });

    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderPage();
    await waitFor(() => expect(screen.getByText("No runs found")).toBeDefined());

    await user.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    await waitFor(() => expect(screen.getByText("Issue one")).toBeDefined());

    await user.click(screen.getByRole("button", { name: /start 1 run/i }));

    await waitFor(() => expect(screen.getByText(/Started 1 run/)).toBeDefined());

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });

    expect(screen.queryByText(/Started 1 run/)).toBeNull();
    vi.useRealTimers();
  });

  it("refetches runs after an SSE run:created event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderPage();
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    const callsBeforeSSE = mockApi.getRuns.mock.calls.length;

    await act(async () => {
      fireSSE({ type: "run:created", runId: "r9" });
    });

    await waitFor(() =>
      expect(mockApi.getRuns.mock.calls.length).toBeGreaterThan(callsBeforeSSE),
    );
  });
});
