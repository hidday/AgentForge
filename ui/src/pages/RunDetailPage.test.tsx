import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";
import type { OpenQuestion } from "@/components/OpenQuestionsPanel.tsx";

const mockUseRun = vi.fn();
const mockUseRunSkills = vi.fn();
const mockUseActiveProcesses = vi.fn();

vi.mock("@/hooks/useRun.ts", () => ({
  useRun: (id: string) => mockUseRun(id),
}));
vi.mock("@/hooks/useRunSkills.ts", () => ({
  useRunSkills: (id: string) => mockUseRunSkills(id),
}));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: (id: string) => mockUseActiveProcesses(id),
}));

vi.mock("@/components/StateBadge.tsx", () => ({
  StateBadge: ({ state }: { state: string }) => (
    <span data-testid="state-badge">{state}</span>
  ),
}));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: ({ currentState }: { currentState: string }) => (
    <div data-testid="workflow-stepper">{currentState}</div>
  ),
}));

let artifactTabsProps: Record<string, unknown> = {};
vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: (props: Record<string, unknown>) => {
    artifactTabsProps = props;
    return <div data-testid="artifact-tabs" />;
  },
}));

let agentOutputProps: Record<string, unknown> = {};
vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: (props: Record<string, unknown>) => {
    agentOutputProps = props;
    return <div data-testid="agent-output-panel" />;
  },
}));

let eventTimelineProps: Record<string, unknown> = {};
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: (props: Record<string, unknown>) => {
    eventTimelineProps = props;
    return <div data-testid="event-timeline" />;
  },
}));

let actionBarProps: Record<string, unknown> = {};
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: (props: Record<string, unknown>) => {
    actionBarProps = props;
    return <div data-testid="action-bar" />;
  },
}));

let openQuestionsCalls: Record<string, unknown>[] = [];
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: (props: Record<string, unknown>) => {
    openQuestionsCalls.push(props);
    return <div data-testid="open-questions-panel">{JSON.stringify(props.questions)}</div>;
  },
}));

vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: ({ runId }: { runId: string }) => (
    <div data-testid="chat-panel">{runId}</div>
  ),
}));

let distilledSkillProps: Record<string, unknown> = {};
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: (props: Record<string, unknown>) => {
    distilledSkillProps = props;
    return <div data-testid="distilled-skill-panel" />;
  },
}));

import { RunDetailPage } from "./RunDetailPage.tsx";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-123",
    linearIssueId: "issue-1",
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
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function makePlanArtifact(openQuestions: OpenQuestion[]): Artifact {
  return {
    id: "artifact-plan",
    runId: "run-123",
    type: "Plan",
    version: 1,
    payloadJson: { openQuestions },
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
  };
}

function renderPage(runId = "run-123") {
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
    artifactTabsProps = {};
    agentOutputProps = {};
    eventTimelineProps = {};
    actionBarProps = {};
    openQuestionsCalls = [];
    distilledSkillProps = {};
    mockUseRunSkills.mockReturnValue({
      data: null,
      loading: false,
      error: null,
    });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "",
      activeProcessId: null,
    });
  });

  it("shows the loading indicator while the run is loading", () => {
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Loading run...")).toBeDefined();
  });

  it("shows an error message when the run fails to load", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: false,
      error: "Network error",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Network error")).toBeDefined();
  });

  it("shows a 'Run not found' message when there is no error but also no data", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders run header details: id, issue title, repo and created timestamp", () => {
    mockUseRun.mockReturnValue({
      data: { run: makeRun(), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("ID:").nextElementSibling?.textContent).toBe("run-123");
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/widgets")).toBeDefined();
    expect(screen.getByTestId("state-badge").textContent).toBe("Implementing");
  });

  it("falls back to linearIssueIdentifier, then truncated linearIssueId, for the issue label", () => {
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ linearIssueTitle: null, linearIssueIdentifier: "ENG-42" }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("ENG-42")).toBeDefined();
  });

  it("falls back to the truncated linearIssueId when both title and identifier are absent", () => {
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({
          linearIssueTitle: null,
          linearIssueIdentifier: null,
          linearIssueId: "abcdefgh12345",
        }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("renders the Linear link only when linearIssueUrl is present", () => {
    const { rerender } = render(
      <MemoryRouter initialEntries={["/runs/run-123"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ linearIssueUrl: "https://linear.app/x" }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    rerender(
      <MemoryRouter initialEntries={["/runs/run-123"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTitle("Open in Linear").getAttribute("href")).toBe(
      "https://linear.app/x",
    );
  });

  it("does not render the Linear link when linearIssueUrl is absent", () => {
    mockUseRun.mockReturnValue({
      data: { run: makeRun({ linearIssueUrl: null }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("renders branch name, PR link, Cursor and Claude links only when branchName/workingDirectory/prNumber are present", () => {
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({
          branchName: "feature/foo",
          workingDirectory: "/work/dir",
          prNumber: 7,
          repo: "acme/widgets",
        }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("feature/foo")).toBeDefined();
    const prLink = screen.getByTitle("Open PR on GitHub");
    expect(prLink.getAttribute("href")).toBe("https://github.com/acme/widgets/pull/7");
    expect(screen.getByTitle("Open in Cursor").getAttribute("href")).toBe(
      "cursor://file/work/dir",
    );
    expect(screen.getByTitle("Open Claude Code session in this run's worktree")).toBeDefined();
    expect(screen.getByTitle("Open Claude Desktop (Code) in this run's worktree")).toBeDefined();
  });

  it("omits branch/editor links and PR link when their underlying fields are absent", () => {
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ branchName: null, workingDirectory: "", prNumber: null }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTitle("Open PR on GitHub")).toBeNull();
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
  });

  it("extracts open questions from the Plan artifact and shows the full list for HumanClarificationNeeded", () => {
    const questions: OpenQuestion[] = [
      { id: "q1", question: "Required?", requiredForExecution: true },
      { id: "q2", question: "Optional?", requiredForExecution: false },
    ];
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "HumanClarificationNeeded" }),
        artifacts: [makePlanArtifact(questions)],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(openQuestionsCalls.length).toBe(1);
    expect(openQuestionsCalls[0]!.questions).toEqual(questions);
    expect(openQuestionsCalls[0]!.readOnly).toBe(false);
  });

  it("shows only optional (non-required) open questions for AwaitingPlanApproval", () => {
    const questions: OpenQuestion[] = [
      { id: "q1", question: "Required?", requiredForExecution: true },
      { id: "q2", question: "Optional?", requiredForExecution: false },
    ];
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "AwaitingPlanApproval" }),
        artifacts: [makePlanArtifact(questions)],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(openQuestionsCalls.length).toBe(1);
    expect(openQuestionsCalls[0]!.questions).toEqual([questions[1]]);
  });

  it("does not render the open questions panel for states other than HumanClarificationNeeded/AwaitingPlanApproval", () => {
    const questions: OpenQuestion[] = [
      { id: "q1", question: "Required?", requiredForExecution: true },
    ];
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "Implementing" }),
        artifacts: [makePlanArtifact(questions)],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("does not render the open questions panel in HumanClarificationNeeded when there are no open questions", () => {
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "HumanClarificationNeeded" }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("passes hasOptionalQuestions=true to ActionBar when optional questions exist in AwaitingPlanApproval", () => {
    const questions: OpenQuestion[] = [
      { id: "q1", question: "Optional?", requiredForExecution: false },
    ];
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "AwaitingPlanApproval" }),
        artifacts: [makePlanArtifact(questions)],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(actionBarProps.hasOptionalQuestions).toBe(true);
  });

  it("passes hasOptionalQuestions=false to ActionBar when there are no optional questions", () => {
    mockUseRun.mockReturnValue({
      data: { run: makeRun({ state: "Implementing" }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(actionBarProps.hasOptionalQuestions).toBe(false);
  });

  it("passes run.state and run.id through to ActionBar, and the processes/output through to AgentOutputPanel", () => {
    const processes = [
      {
        id: "p1",
        pid: 1,
        command: "echo",
        runId: "run-123",
        stage: "exec",
        runtime: "node",
        startedAt: "2024-01-01T00:00:00Z",
        elapsedMs: 0,
      },
    ];
    mockUseActiveProcesses.mockReturnValue({
      processes,
      hasActive: true,
      output: "hello world",
      activeProcessId: "p1",
    });
    mockUseRun.mockReturnValue({
      data: { run: makeRun({ id: "run-123", state: "Implementing" }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(actionBarProps.runId).toBe("run-123");
    expect(actionBarProps.state).toBe("Implementing");
    expect(agentOutputProps.processes).toEqual(processes);
    expect(agentOutputProps.output).toBe("hello world");
  });

  it("passes events through to WorkflowStepper and EventTimeline", () => {
    const events: RunEventRecord[] = [
      {
        id: "ev-1",
        runId: "run-123",
        eventType: "state-changed",
        source: "system",
        payloadJson: { to: "Implementing" },
        createdAt: "2024-01-01T00:00:00Z",
      },
    ];
    mockUseRun.mockReturnValue({
      data: { run: makeRun(), artifacts: [], events },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByTestId("workflow-stepper").textContent).toBe("Implementing");
    expect(eventTimelineProps.events).toEqual(events);
  });

  it("passes skills data, loading, and error states through to DistilledSkillPanel", () => {
    mockUseRunSkills.mockReturnValue({
      data: {
        distilledSkill: { id: "skill-1" },
        distillationDecision: { id: "decision-1" },
      },
      loading: true,
      error: "skill error",
    });
    mockUseRun.mockReturnValue({
      data: { run: makeRun(), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(distilledSkillProps.distilledSkill).toEqual({ id: "skill-1" });
    expect(distilledSkillProps.distillationDecision).toEqual({ id: "decision-1" });
    expect(distilledSkillProps.loading).toBe(true);
    expect(distilledSkillProps.error).toBe("skill error");
  });

  it("defaults distilledSkill/distillationDecision to null when skills data is absent", () => {
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null });
    mockUseRun.mockReturnValue({
      data: { run: makeRun(), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(distilledSkillProps.distilledSkill).toBeNull();
    expect(distilledSkillProps.distillationDecision).toBeNull();
  });

  it("renders the ChatPanel with the run's id and passes artifacts to ArtifactTabs", () => {
    const artifacts: Artifact[] = [makePlanArtifact([])];
    mockUseRun.mockReturnValue({
      data: { run: makeRun({ id: "run-999" }), artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage("run-999");
    expect(screen.getByTestId("chat-panel").textContent).toBe("run-999");
    expect(artifactTabsProps.artifacts).toEqual(artifacts);
  });

  it("calls refetch (via onSubmitted) when the open questions panel reports submission", () => {
    const refetch = vi.fn();
    const questions: OpenQuestion[] = [
      { id: "q1", question: "Required?", requiredForExecution: true },
    ];
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "HumanClarificationNeeded" }),
        artifacts: [makePlanArtifact(questions)],
        events: [],
      },
      loading: false,
      error: null,
      refetch,
    });
    renderPage();
    act(() => {
      (openQuestionsCalls[0]!.onSubmitted as () => void)();
    });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("scrolls to the questions panel when ActionBar's onScrollToQuestions is invoked", () => {
    const scrollIntoView = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;

    const questions: OpenQuestion[] = [
      { id: "q1", question: "Required?", requiredForExecution: true },
    ];
    mockUseRun.mockReturnValue({
      data: {
        run: makeRun({ state: "HumanClarificationNeeded" }),
        artifacts: [makePlanArtifact(questions)],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    act(() => {
      (actionBarProps.onScrollToQuestions as () => void)();
    });
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });

    Element.prototype.scrollIntoView = originalScrollIntoView;
  });
});
