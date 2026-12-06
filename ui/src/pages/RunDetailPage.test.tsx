import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRun: vi.fn(),
    getRunSkills: vi.fn(),
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
    sendChatMessage: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";
import { RunDetailPage } from "./RunDetailPage.tsx";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

class MockEventSource {
  onmessage: ((msg: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  close() {}
}

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "issue-12345678",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the bug",
    linearIssueUrl: "https://linear.app/team/issue/ENG-1",
    repo: "org/repo",
    branchName: "feat/fix",
    prNumber: 7,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/repo",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderPage(runId = "run-1") {
  return render(
    <MemoryRouter initialEntries={[`/runs/${runId}`]}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    mockApi.getRunSkills.mockResolvedValue({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    });
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a loading state before the run data arrives", () => {
    mockApi.getRun.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByText("Loading run...")).toBeDefined();
  });

  it("shows an error message when the run fails to load", async () => {
    mockApi.getRun.mockRejectedValue(new Error("not found"));
    renderPage();
    await waitFor(() => expect(screen.getByText("not found")).toBeDefined());
  });

  it("shows a fallback 'Run not found' message when there is no error but no data", async () => {
    mockApi.getRun.mockResolvedValue(undefined as never);
    renderPage();
    await waitFor(() => expect(screen.getByText("Run not found")).toBeDefined());
  });

  it("renders run header details once loaded", async () => {
    mockApi.getRun.mockResolvedValue({ run: makeRun(), artifacts: [], events: [] });
    renderPage();
    await waitFor(() => expect(screen.getByText("Fix the bug")).toBeDefined());
    expect(screen.getByText("org/repo")).toBeDefined();
    expect(screen.getByText("feat/fix")).toBeDefined();
    expect(screen.getByText("PR #7")).toBeDefined();
  });

  it("falls back to the issue identifier and truncated id when no title/identifier exist", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueUrl: null }),
      artifacts: [],
      events: [],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("issue-12")).toBeDefined());
  });

  it("shows the open-questions panel prominently when clarification is needed", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [
        {
          id: "a1",
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: {
            openQuestions: [
              { id: "q1", question: "What about auth?", requiredForExecution: true },
            ],
          },
          rawText: "{}",
          createdAt: "2024-01-01T00:00:00Z",
        },
      ],
      events: [],
    });
    renderPage();
    await waitFor(() => expect(screen.getAllByText("What about auth?").length).toBeGreaterThan(0));
  });

  it("shows optional questions as a secondary panel when awaiting plan approval", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "AwaitingPlanApproval" }),
      artifacts: [
        {
          id: "a1",
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: {
            openQuestions: [
              { id: "q1", question: "Optional detail?", requiredForExecution: false },
            ],
          },
          rawText: "{}",
          createdAt: "2024-01-01T00:00:00Z",
        },
      ],
      events: [],
    });
    renderPage();
    await waitFor(() =>
      expect(screen.getAllByText("Optional detail?").length).toBeGreaterThan(0),
    );
    // The ActionBar's optional-questions button should also be present.
    expect(screen.getByText("Answer Optional Questions")).toBeDefined();
  });

  it("does not render the Cursor/Claude deep links when there is no working directory", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ branchName: "feat/fix", workingDirectory: "" }),
      artifacts: [],
      events: [],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Fix the bug")).toBeDefined());
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
  });

  it("scrolls to the questions panel when 'Answer Questions' is clicked, without crashing when the panel is empty", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [],
      events: [],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Answer Questions")).toBeDefined());

    await userEvent.click(screen.getByText("Answer Questions"));
    // No open questions were rendered (empty plan), so the ref is null;
    // the click should be a no-op rather than throwing.
    expect(screen.getByText("Answer Questions")).toBeDefined();
  });

  it("scrolls the questions panel into view when it is rendered", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLDivElement.prototype, "scrollIntoView", {
      value: scrollIntoView,
      writable: true,
      configurable: true,
    });

    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [
        {
          id: "a1",
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: {
            openQuestions: [
              { id: "q1", question: "Which env?", requiredForExecution: true },
            ],
          },
          rawText: "{}",
          createdAt: "2024-01-01T00:00:00Z",
        },
      ],
      events: [],
    });
    renderPage();
    await waitFor(() => expect(screen.getByText("Answer Questions")).toBeDefined());

    await userEvent.click(screen.getByText("Answer Questions"));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });

    // @ts-expect-error cleanup the test-only stub
    delete HTMLDivElement.prototype.scrollIntoView;
  });

  it("renders the Cursor and Claude deep links when branch and working dir are present", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun(),
      artifacts: [],
      events: [],
    });
    renderPage();
    await waitFor(() => expect(screen.getByTitle("Open in Cursor")).toBeDefined());
    expect(screen.getByTitle("Open Claude Code session in this run's worktree")).toBeDefined();
  });
});
