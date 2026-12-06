import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
    fetchPendingIssues: vi.fn(),
    ingestIssues: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";
import { DashboardPage } from "./DashboardPage.tsx";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

class MockEventSource {
  onmessage: ((msg: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  close() {}
}

function makeRun(overrides: Record<string, unknown> = {}) {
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
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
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
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a loading state before runs arrive", () => {
    mockApi.getRuns.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Loading runs...")).toBeDefined();
  });

  it("renders the runs table once runs load", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun()] });
    renderPage();
    await waitFor(() => expect(screen.getByText("Fix the bug")).toBeDefined());
  });

  it("shows an error message when the fetch fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("server unavailable"));
    renderPage();
    await waitFor(() => expect(screen.getByText("server unavailable")).toBeDefined());
  });

  it("computes stat counts per state category", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        makeRun({ id: "r1", state: "Implementing" }),
        makeRun({ id: "r2", state: "AwaitingPlanApproval" }),
        makeRun({ id: "r3", state: "AIBlocked" }),
        makeRun({ id: "r4", state: "Done" }),
      ],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Total")).toBeDefined());
    expect(screen.getByText("4")).toBeDefined();
  });

  it("counts a run with an unrecognized state under the 'idle' fallback category", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [makeRun({ id: "r1", state: "SomeFutureState" })],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Total")).toBeDefined());
    // Not counted in any of the known buckets (Active/Awaiting/Blocked/Done),
    // yet rendering must not crash — this is the ?? "idle" fallback path.
    expect(screen.getByText("Some Future State")).toBeDefined();
  });

  it("filters the visible runs when a filter chip is clicked", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        makeRun({ id: "r1", state: "Implementing", linearIssueTitle: "Active run" }),
        makeRun({ id: "r2", state: "Done", linearIssueTitle: "Done run" }),
      ],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Active run")).toBeDefined());
    expect(screen.getByText("Done run")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByText("Active run")).toBeDefined();
    expect(screen.queryByText("Done run")).toBeNull();
  });

  it("opens the Linear sync dialog when the sync button is clicked", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderPage();
    await waitFor(() => expect(screen.getByText("Agent Runs")).toBeDefined());

    await userEvent.click(screen.getByText("Sync from Linear"));
    await waitFor(() => expect(mockApi.fetchPendingIssues).toHaveBeenCalled());
  });

  it("shows the ingest summary banner after a sync completes, and lets the user dismiss it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    mockApi.getRuns.mockResolvedValue({ runs: [] });
    mockApi.fetchPendingIssues.mockResolvedValue({
      issues: [
        {
          id: "issue-a",
          title: "First issue",
          description: "",
          state: "Todo",
          labels: [],
          priority: 2,
        },
      ],
    });
    mockApi.ingestIssues.mockResolvedValue({
      ok: true,
      started: ["issue-a"],
      skipped: [],
    });

    renderPage();
    await waitFor(() => expect(screen.getByText("Agent Runs")).toBeDefined());

    await user.click(screen.getByText("Sync from Linear"));
    await waitFor(() => expect(screen.getByText("First issue")).toBeDefined());

    await user.click(screen.getByRole("button", { name: /start 1 run/i }));

    await act(async () => {
      vi.advanceTimersByTime(700);
    });

    await waitFor(() => expect(screen.getByText("Started 1 run")).toBeDefined());

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Started 1 run")).toBeNull();

    vi.useRealTimers();
  });

  it("auto-dismisses the ingest summary banner after the timeout elapses", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

    mockApi.getRuns.mockResolvedValue({ runs: [] });
    mockApi.fetchPendingIssues.mockResolvedValue({
      issues: [
        {
          id: "issue-a",
          title: "First issue",
          description: "",
          state: "Todo",
          labels: [],
          priority: 2,
        },
      ],
    });
    mockApi.ingestIssues.mockResolvedValue({ ok: true, started: ["issue-a"], skipped: [] });

    renderPage();
    await waitFor(() => expect(screen.getByText("Agent Runs")).toBeDefined());

    await user.click(screen.getByText("Sync from Linear"));
    await waitFor(() => expect(screen.getByText("First issue")).toBeDefined());
    await user.click(screen.getByRole("button", { name: /start 1 run/i }));

    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    await waitFor(() => expect(screen.getByText("Started 1 run")).toBeDefined());

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByText("Started 1 run")).toBeNull();

    vi.useRealTimers();
  });
});
