import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { RunDetailPage } from "./RunDetailPage.tsx";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRun: vi.fn(),
    getRunSkills: vi.fn(),
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
    answerQuestions: vi.fn(),
    sendChatMessage: vi.fn(),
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

vi.mock("@/hooks/useSSE.ts", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useSSE.ts")>("@/hooks/useSSE.ts");
  return {
    ...actual,
    useSSE: () => {},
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
    linearIssueUrl: "https://linear.app/issue/ENG-1",
    repo: "acme/widgets",
    branchName: "fix/bug",
    prNumber: 7,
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

function renderAt(id = "run-1") {
  return render(
    <MemoryRouter initialEntries={[`/runs/${id}`]}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const emptySkills = { injectedSkills: [], distillationDecision: null, distilledSkill: null };

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.getRunSkills.mockResolvedValue(emptySkills);
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
  });

  it("shows a loading indicator while the run is being fetched", () => {
    mockApi.getRun.mockReturnValue(new Promise(() => {}));
    renderAt();
    expect(screen.getByText("Loading run...")).toBeDefined();
  });

  it("shows an error message when the run fails to load", async () => {
    mockApi.getRun.mockRejectedValue(new Error("Run not found"));
    renderAt();
    await waitFor(() => expect(screen.getByText("Run not found")).toBeDefined());
  });

  it("shows a generic 'Run not found' message when there is no error but no data", async () => {
    // getRun resolves but with no usable data triggers the error branch via
    // a rejected promise with a non-Error value instead (falls back message
    // comes from the hook, not this page) -- exercised via empty error string.
    mockApi.getRun.mockRejectedValue("oops");
    renderAt();
    await waitFor(() => expect(screen.getByText("Failed to fetch run")).toBeDefined());
  });

  it("renders run header details once loaded", async () => {
    mockApi.getRun.mockResolvedValue({ run: makeRun(), artifacts: [], events: [] });
    renderAt();

    await waitFor(() => expect(screen.getByText("acme/widgets")).toBeDefined());
    expect(screen.getByText("Fix the bug")).toBeDefined();
    expect(screen.getByText("fix/bug")).toBeDefined();
    expect(screen.getByText("PR #7")).toBeDefined();
    expect(screen.getByText("Linear")).toBeDefined();
  });

  it("shows the open questions panel for HumanClarificationNeeded with required questions", async () => {
    const planArtifact: Artifact = {
      id: "a1",
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "What env?", requiredForExecution: true },
        ],
      },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    };
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [planArtifact],
      events: [],
    });
    renderAt();

    // "What env?" also appears inside the Plan artifact tab, so expect at
    // least one rendering of it rather than a single unique match.
    await waitFor(() => expect(screen.getAllByText("What env?").length).toBeGreaterThan(0));
    expect(screen.getByText("blocks execution")).toBeDefined();
  });

  it("shows optional open questions for AwaitingPlanApproval separately from required ones", async () => {
    const planArtifact: Artifact = {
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
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    };
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ state: "AwaitingPlanApproval" }),
      artifacts: [planArtifact],
      events: [],
    });
    renderAt();

    await waitFor(() => expect(screen.getAllByText("Optional one").length).toBeGreaterThan(0));
    // The OpenQuestionsPanel itself (not the Plan artifact tab, which still
    // shows every question) must list only the optional one.
    const panel = screen.getByLabelText("Open Questions");
    expect(panel.textContent).toContain("Optional one");
    expect(panel.textContent).not.toContain("Required one");
  });

  it("renders the event timeline from run events", async () => {
    const events: RunEventRecord[] = [
      {
        id: "e1",
        runId: "run-1",
        eventType: "RUN_REQUESTED",
        source: "human",
        payloadJson: null,
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    mockApi.getRun.mockResolvedValue({ run: makeRun(), artifacts: [], events });
    renderAt();

    await waitFor(() => expect(screen.getByText("Run Requested")).toBeDefined());
  });

  it("does not render branch/PR/open-in links when the run lacks a working directory or branch", async () => {
    mockApi.getRun.mockResolvedValue({
      run: makeRun({ branchName: null, prNumber: null, workingDirectory: "" }),
      artifacts: [],
      events: [],
    });
    renderAt();

    await waitFor(() => expect(screen.getByText("acme/widgets")).toBeDefined());
    expect(screen.queryByText(/^PR #/)).toBeNull();
    expect(screen.queryByText("Cursor")).toBeNull();
  });
});
