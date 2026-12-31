import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { RunDetailPage } from "./RunDetailPage.tsx";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

vi.mock("@/hooks/useRun.ts", () => ({ useRun: vi.fn() }));
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: vi.fn() }));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({ useActiveProcesses: vi.fn() }));

vi.mock("@/api/client.ts", () => ({
  api: {
    sendChatMessage: vi.fn().mockResolvedValue({ reply: "ok", durationMs: 1 }),
    rejectPlan: vi.fn(),
    reReviewPlan: vi.fn(),
    revisePlan: vi.fn(),
    approvePlan: vi.fn(),
    approveReview: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
    retryStage: vi.fn(),
    answerQuestions: vi.fn(),
  },
}));

import { useRun } from "@/hooks/useRun.ts";
import { useRunSkills } from "@/hooks/useRunSkills.ts";
import { useActiveProcesses } from "@/hooks/useActiveProcesses.ts";

const mockUseRun = useRun as unknown as ReturnType<typeof vi.fn>;
const mockUseRunSkills = useRunSkills as unknown as ReturnType<typeof vi.fn>;
const mockUseActiveProcesses = useActiveProcesses as unknown as ReturnType<typeof vi.fn>;

function makeRun(overrides: Partial<Run>): Run {
  return {
    id: "run-12345678",
    linearIssueId: "issue-12345678",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: null,
    repo: "acme/widgets",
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
    latestArtifactVersion: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function renderPage(run: Run, artifacts: Artifact[] = [], events: RunEventRecord[] = []) {
  mockUseRun.mockReturnValue({
    data: { run, artifacts, events },
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseRunSkills.mockReturnValue({
    data: null,
    loading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseActiveProcesses.mockReturnValue({
    processes: [],
    hasActive: false,
    output: "",
    activeProcessId: null,
  });

  return render(
    <MemoryRouter initialEntries={[`/runs/${run.id}`]}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading indicator while the run is loading", () => {
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "",
      activeProcessId: null,
    });

    render(
      <MemoryRouter initialEntries={["/runs/run-1"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("Loading run...")).toBeDefined();
  });

  it("shows an error message when the run fetch fails", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: false,
      error: "not found",
      refetch: vi.fn(),
    });
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "",
      activeProcessId: null,
    });

    render(
      <MemoryRouter initialEntries={["/runs/run-1"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("not found")).toBeDefined();
  });

  it("renders run header details including id, issue, and repo", () => {
    renderPage(makeRun({}));

    expect(screen.getByText("run-1234")).toBeDefined();
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/widgets")).toBeDefined();
  });

  it("shows a GitHub PR link when prNumber is set", () => {
    renderPage(makeRun({ prNumber: 7, branchName: "feature/x" }));
    const link = screen.getByTitle("Open PR on GitHub");
    expect(link.getAttribute("href")).toBe("https://github.com/acme/widgets/pull/7");
  });

  it("does not show a PR link when there is no PR number", () => {
    renderPage(makeRun({ prNumber: null }));
    expect(screen.queryByTitle("Open PR on GitHub")).toBeNull();
  });

  it("shows the branch name and editor links when branchName is set", () => {
    renderPage(makeRun({ branchName: "feature/x" }));
    expect(screen.getByText("feature/x")).toBeDefined();
    expect(screen.getByTitle("Open in Cursor")).toBeDefined();
    expect(
      screen.getByTitle("Open Claude Code session in this run's worktree"),
    ).toBeDefined();
  });

  it("shows the open-questions panel prominently in HumanClarificationNeeded", () => {
    const artifacts: Artifact[] = [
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
        rawText: "",
        createdAt: new Date().toISOString(),
      },
    ];
    renderPage(makeRun({ state: "HumanClarificationNeeded" }), artifacts);

    expect(screen.getAllByText("Which env?").length).toBeGreaterThan(0);
    // The interactive OpenQuestionsPanel renders a "Required" badge for the question.
    expect(screen.getByText("Required")).toBeDefined();
  });

  it("shows only optional questions in the interactive panel during AwaitingPlanApproval", () => {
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
        rawText: "",
        createdAt: new Date().toISOString(),
      },
    ];
    renderPage(makeRun({ state: "AwaitingPlanApproval" }), artifacts);

    // Only the optional question gets an interactive answer field with an "Optional" badge;
    // the required question is shown in the Plan view but not given a "Required" badge here.
    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.getByText("Optional")).toBeDefined();
    expect(screen.getAllByText("Optional one").length).toBeGreaterThan(0);
  });

  it("scrolls to the questions panel when the action bar's Answer Questions button is clicked", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    const artifacts: Artifact[] = [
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
        rawText: "",
        createdAt: new Date().toISOString(),
      },
    ];
    renderPage(makeRun({ state: "HumanClarificationNeeded" }), artifacts);

    await userEvent.click(screen.getByRole("button", { name: /Answer Questions/ }));

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("renders the workflow stepper and an empty-state event timeline", () => {
    renderPage(makeRun({}));
    expect(screen.getByText("Workflow")).toBeDefined();
    expect(screen.getByText("No events yet")).toBeDefined();
  });
});
