import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

const mockUseRun = vi.fn();
const mockUseRunSkills = vi.fn();
const mockUseActiveProcesses = vi.fn();

vi.mock("@/hooks/useRun.ts", () => ({ useRun: (id: string) => mockUseRun(id) }));
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: (id: string) => mockUseRunSkills(id) }));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: (id: string) => mockUseActiveProcesses(id),
}));

vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: () => <div data-testid="agent-output" />,
}));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: () => <div data-testid="distilled-skill" />,
}));
vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: () => <div data-testid="artifact-tabs" />,
}));
vi.mock("@/components/ChatPanel.tsx", () => ({ ChatPanel: () => <div data-testid="chat-panel" /> }));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: () => <div data-testid="event-timeline" />,
}));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: () => <div data-testid="workflow-stepper" />,
}));
let actionBarProps: Record<string, unknown> = {};
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: (props: Record<string, unknown>) => {
    actionBarProps = props;
    return <div data-testid="action-bar" />;
  },
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({ questions }: { questions: unknown[] }) => (
    <div data-testid="open-questions">{questions.length} questions</div>
  ),
}));

import { RunDetailPage } from "./RunDetailPage.tsx";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-12345678",
    linearIssueId: "lin-1234",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: null,
    repo: "acme/app",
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
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderPage(data: { run: Run; artifacts: Artifact[]; events: RunEventRecord[] } | null, extra: Partial<{ loading: boolean; error: string | null }> = {}) {
  mockUseRun.mockReturnValue({
    data,
    loading: extra.loading ?? false,
    error: extra.error ?? null,
    refetch: vi.fn(),
  });
  mockUseRunSkills.mockReturnValue({
    data: { injectedSkills: [], distillationDecision: null, distilledSkill: null },
    loading: false,
    error: null,
  });
  mockUseActiveProcesses.mockReturnValue({ processes: [], output: "", hasActive: false, activeProcessId: null });

  return render(
    <MemoryRouter initialEntries={["/runs/run-12345678"]}>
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
    renderPage(null, { loading: true });
    expect(screen.getByText("Loading run...")).toBeDefined();
  });

  it("shows an error message when the fetch failed", () => {
    renderPage(null, { error: "boom" });
    expect(screen.getByText("boom")).toBeDefined();
  });

  it("shows a 'Run not found' fallback when there's no error but also no data", () => {
    renderPage(null);
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders the run header with a truncated id and issue title once loaded", () => {
    renderPage({ run: makeRun(), artifacts: [], events: [] });
    expect(screen.getByText("run-1234")).toBeDefined();
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/app")).toBeDefined();
  });

  it("falls back to the issue identifier, then a truncated issue id, when no title is set", () => {
    const { unmount } = renderPage({
      run: makeRun({ linearIssueTitle: null }),
      artifacts: [],
      events: [],
    });
    expect(screen.getByText("LIN-1")).toBeDefined();
    unmount();

    renderPage({
      run: makeRun({ linearIssueTitle: null, linearIssueIdentifier: null }),
      artifacts: [],
      events: [],
    });
    expect(screen.getByText("lin-1234")).toBeDefined();
  });

  it("shows the Linear link only when linearIssueUrl is present", () => {
    const { unmount } = renderPage({
      run: makeRun({ linearIssueUrl: "https://linear.app/issue/1" }),
      artifacts: [],
      events: [],
    });
    expect(screen.getByTitle("Open in Linear")).toBeDefined();
    unmount();

    renderPage({ run: makeRun({ linearIssueUrl: null }), artifacts: [], events: [] });
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("shows the branch, PR, Cursor and Claude links only when a branch and working directory exist", () => {
    renderPage({
      run: makeRun({ branchName: "feature/x", workingDirectory: "/work", prNumber: 7 }),
      artifacts: [],
      events: [],
    });
    expect(screen.getByText("feature/x")).toBeDefined();
    expect(screen.getByTitle("Open PR on GitHub")).toBeDefined();
    expect(screen.getByTitle("Open in Cursor")).toBeDefined();
    expect(screen.getByTitle("Open Claude Code session in this run's worktree")).toBeDefined();
    expect(screen.getByTitle("Open Claude Desktop (Code) in this run's worktree")).toBeDefined();
  });

  it("omits the branch-dependent links when there is no branch", () => {
    renderPage({ run: makeRun({ branchName: null }), artifacts: [], events: [] });
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
    expect(screen.queryByTitle("Open Claude Code session in this run's worktree")).toBeNull();
  });

  it("shows the required-question panel prominently when HumanClarificationNeeded with open questions", () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-12345678",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "Which env?", requiredForExecution: true },
            { id: "q2", question: "Optional?", requiredForExecution: false },
          ],
        },
        rawText: "",
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    renderPage({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts,
      events: [],
    });
    expect(screen.getByTestId("open-questions").textContent).toBe("2 questions");
  });

  it("shows only optional questions in the secondary panel during AwaitingPlanApproval", () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-12345678",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "Required", requiredForExecution: true },
            { id: "q2", question: "Optional", requiredForExecution: false },
          ],
        },
        rawText: "",
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    renderPage({
      run: makeRun({ state: "AwaitingPlanApproval" }),
      artifacts,
      events: [],
    });
    expect(screen.getByTestId("open-questions").textContent).toBe("1 questions");
  });

  it("does not show either open-questions panel when there is no Plan artifact", () => {
    renderPage({ run: makeRun({ state: "AwaitingPlanApproval" }), artifacts: [], events: [] });
    expect(screen.queryByTestId("open-questions")).toBeNull();
  });

  it("renders the core child panels: agent output, artifact tabs, chat, events, action bar", () => {
    renderPage({ run: makeRun(), artifacts: [], events: [] });
    expect(screen.getByTestId("agent-output")).toBeDefined();
    expect(screen.getByTestId("artifact-tabs")).toBeDefined();
    expect(screen.getByTestId("chat-panel")).toBeDefined();
    expect(screen.getByTestId("event-timeline")).toBeDefined();
    expect(screen.getByTestId("action-bar")).toBeDefined();
    expect(screen.getByTestId("workflow-stepper")).toBeDefined();
  });

  it("scrolls the mounted questions panel into view when ActionBar's onScrollToQuestions fires", () => {
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-12345678",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
        },
        rawText: "",
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    renderPage({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts,
      events: [],
    });

    (actionBarProps.onScrollToQuestions as () => void)();
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("does not throw when onScrollToQuestions fires with no questions panel mounted", () => {
    renderPage({ run: makeRun(), artifacts: [], events: [] });
    expect(() => (actionBarProps.onScrollToQuestions as () => void)()).not.toThrow();
  });
});
