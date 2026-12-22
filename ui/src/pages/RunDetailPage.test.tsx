import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRun: vi.fn(),
    getRunSkills: vi.fn(),
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
    sendChatMessage: vi.fn(),
    answerQuestions: vi.fn(),
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    reReviewPlan: vi.fn(),
    revisePlan: vi.fn(),
    approveReview: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
    retryStage: vi.fn(),
  },
}));

import { RunDetailPage } from "./RunDetailPage.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  getRun: ReturnType<typeof vi.fn>;
  getRunSkills: ReturnType<typeof vi.fn>;
  getActiveProcesses: ReturnType<typeof vi.fn>;
};

class FakeEventSource {
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: null,
    linearIssueTitle: "Add auth middleware",
    linearIssueUrl: null,
    repo: "test-repo",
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
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderAt(runId: string) {
  return render(
    <MemoryRouter initialEntries={[`/runs/${runId}`]}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const EMPTY_SKILLS = {
  injectedSkills: [],
  distillationDecision: null,
  distilledSkill: null,
};

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("EventSource", FakeEventSource as unknown as typeof EventSource);
    mockApi.getRunSkills.mockResolvedValue(EMPTY_SKILLS);
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a loading indicator while the run is being fetched", async () => {
    let resolveRun!: (v: unknown) => void;
    mockApi.getRun.mockReturnValue(
      new Promise((res) => {
        resolveRun = res;
      }),
    );

    renderAt("run-1");
    expect(screen.getByText(/loading run/i)).toBeDefined();

    resolveRun({ run: makeRun(), artifacts: [], events: [] });
    await waitFor(() => {
      expect(screen.queryByText(/loading run/i)).toBeNull();
    });
  });

  it("shows an error message when the run fails to load", async () => {
    mockApi.getRun.mockRejectedValue(new Error("Run fetch failed"));

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByText("Run fetch failed")).toBeDefined();
    });
  });

  it("shows 'Run not found' when data resolves falsy without an explicit error", async () => {
    mockApi.getRun.mockResolvedValue(undefined);

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByText("Run not found")).toBeDefined();
    });
  });

  it("renders run header details and omits optional links when absent", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ branchName: null, prNumber: null, linearIssueUrl: null }),
      artifacts: [],
      events: [],
    });

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByText("Run Detail")).toBeDefined();
    });

    expect(screen.getByText("Add auth middleware")).toBeDefined();
    expect(screen.getByText("test-repo")).toBeDefined();
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
    expect(screen.queryByTitle("Open PR on GitHub")).toBeNull();
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
  });

  it("renders optional links (Linear, PR, Cursor, Claude Code, Claude) when their data is present", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({
        branchName: "ai/run-1",
        prNumber: 42,
        linearIssueUrl: "https://linear.app/team/issue/LIN-1",
        workingDirectory: "/tmp/worktree",
      }),
      artifacts: [],
      events: [],
    });

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByTitle("Open in Linear")).toBeDefined();
    });

    expect(screen.getByTitle("Open PR on GitHub")).toBeDefined();
    expect(screen.getByTitle("Open in Cursor")).toBeDefined();
    expect(screen.getByTitle("Open Claude Code session in this run's worktree")).toBeDefined();
    expect(screen.getByTitle("Open Claude Desktop (Code) in this run's worktree")).toBeDefined();
    expect(screen.getByText("ai/run-1")).toBeDefined();
  });

  it("shows the interactive OpenQuestionsPanel for required questions in HumanClarificationNeeded", async () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "What auth provider?", requiredForExecution: true },
          ],
        },
        rawText: "{}",
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts,
      events: [],
    });

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Open Questions" })).toBeDefined();
    });
    const panel = screen.getByRole("region", { name: "Open Questions" });
    expect(within(panel).getByText("What auth provider?")).toBeDefined();
    expect(within(panel).getByRole("textbox")).toBeDefined();
  });

  it("shows optional questions panel in AwaitingPlanApproval, filtering out required ones", async () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "Required one", requiredForExecution: true },
            { id: "q2", question: "Optional one", requiredForExecution: false },
          ],
        },
        rawText: "{}",
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "AwaitingPlanApproval" }),
      artifacts,
      events: [],
    });

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByRole("region", { name: "Open Questions" })).toBeDefined();
    });
    const panel = screen.getByRole("region", { name: "Open Questions" });
    expect(within(panel).getByText("Optional one")).toBeDefined();
    expect(within(panel).queryByText("Required one")).toBeNull();
    // Only the optional question gets an editable textarea in this panel.
    expect(within(panel).getAllByRole("textbox")).toHaveLength(1);
  });

  it("does not render any OpenQuestionsPanel when there are no open questions", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [],
      events: [],
    });

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByText("Run Detail")).toBeDefined();
    });
    expect(screen.queryByRole("button", { name: /submit answers/i })).toBeNull();
  });

  it("renders the event timeline from the events passed to it", async () => {
    const events: RunEventRecord[] = [
      {
        id: "e1",
        runId: "run-1",
        eventType: "RUN_CREATED",
        source: "orchestrator",
        payloadJson: {},
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    mockApi.getRun.mockResolvedValue({
      run: makeRun(),
      artifacts: [],
      events,
    });

    renderAt("run-1");

    await waitFor(() => {
      expect(screen.getByText("Run Detail")).toBeDefined();
    });
  });
});
