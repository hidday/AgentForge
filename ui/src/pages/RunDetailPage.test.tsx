import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";
import type { OpenQuestion } from "@/components/OpenQuestionsPanel.tsx";

const {
  mockUseParams,
  mockUseRun,
  mockRunRefetch,
  mockUseRunSkills,
  mockUseActiveProcesses,
} = vi.hoisted(() => ({
  mockUseParams: vi.fn(),
  mockUseRun: vi.fn(),
  mockRunRefetch: vi.fn(),
  mockUseRunSkills: vi.fn(),
  mockUseActiveProcesses: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useParams: () => mockUseParams(),
  Link: ({ to, children, ...rest }: { to: string; children: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));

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
    <div data-testid="state-badge">{state}</div>
  ),
}));

vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: ({
    currentState,
    events,
  }: {
    currentState: string;
    events: RunEventRecord[];
  }) => (
    <div data-testid="workflow-stepper">
      {currentState}:{events.length}
    </div>
  ),
}));

vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: ({ artifacts }: { artifacts: Artifact[] }) => (
    <div data-testid="artifact-tabs">{artifacts.length}</div>
  ),
}));

vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: ({
    processes,
    output,
  }: {
    processes: unknown[];
    output: string;
  }) => (
    <div data-testid="agent-output-panel">
      {processes.length}:{output}
    </div>
  ),
}));

vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: ({ events }: { events: RunEventRecord[] }) => (
    <div data-testid="event-timeline">{events.length}</div>
  ),
}));

vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: ({
    runId,
    state,
    onAction,
    onScrollToQuestions,
    hasOptionalQuestions,
  }: {
    runId: string;
    state: string;
    onAction: () => void;
    onScrollToQuestions?: () => void;
    hasOptionalQuestions?: boolean;
  }) => (
    <div data-testid="action-bar">
      <span data-testid="action-bar-run-id">{runId}</span>
      <span data-testid="action-bar-state">{state}</span>
      <span data-testid="action-bar-has-optional">
        {String(hasOptionalQuestions)}
      </span>
      <button onClick={onAction}>action-bar-action</button>
      <button onClick={onScrollToQuestions}>action-bar-scroll</button>
    </div>
  ),
}));

vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({
    questions,
    runId,
    readOnly,
    runState,
    onSubmitted,
  }: {
    questions: OpenQuestion[];
    runId: string;
    readOnly: boolean;
    runState?: string;
    onSubmitted?: () => void;
  }) => (
    <div data-testid="open-questions-panel">
      <span data-testid="oqp-count">{questions.length}</span>
      <span data-testid="oqp-run-id">{runId}</span>
      <span data-testid="oqp-readonly">{String(readOnly)}</span>
      <span data-testid="oqp-run-state">{runState}</span>
      <button onClick={onSubmitted}>oqp-submit</button>
    </div>
  ),
}));

vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: ({
    runId,
    artifacts,
  }: {
    runId: string;
    artifacts: Artifact[];
  }) => (
    <div data-testid="chat-panel">
      {runId}:{artifacts.length}
    </div>
  ),
}));

vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: ({
    distilledSkill,
    distillationDecision,
    loading,
    error,
  }: {
    distilledSkill: { name: string | null } | null;
    distillationDecision: unknown;
    loading: boolean;
    error: string | null;
  }) => (
    <div data-testid="distilled-skill-panel">
      <span data-testid="dsp-skill">{distilledSkill?.name ?? "none"}</span>
      <span data-testid="dsp-decision">
        {distillationDecision ? "has-decision" : "no-decision"}
      </span>
      <span data-testid="dsp-loading">{String(loading)}</span>
      <span data-testid="dsp-error">{error ?? "none"}</span>
    </div>
  ),
}));

import { RunDetailPage } from "./RunDetailPage.tsx";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-abcdef1234",
    linearIssueId: "issue-abcdef1234",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: "https://linear.app/team/issue/ENG-42",
    repo: "org/repo",
    branchName: "feature/fix",
    prNumber: 7,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/work/dir",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-abcdef1234",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeEvent(overrides: Partial<RunEventRecord> = {}): RunEventRecord {
  return {
    id: "event-1",
    runId: "run-abcdef1234",
    eventType: "RUN_REQUESTED",
    source: "system",
    payloadJson: null,
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function makeQuestion(overrides: Partial<OpenQuestion> = {}): OpenQuestion {
  return {
    id: "q1",
    question: "What should happen?",
    requiredForExecution: true,
    ...overrides,
  };
}

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseParams.mockReturnValue({ id: "run-abcdef1234" });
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

  it("shows the loading indicator while the run is loading, with no other sections", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: true,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.getByText(/loading run/i)).toBeDefined();
    expect(screen.queryByTestId("action-bar")).toBeNull();
  });

  it("shows the error message when the hook surfaces an error", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: false,
      error: "Boom",
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.getByText("Boom")).toBeDefined();
    expect(screen.queryByTestId("action-bar")).toBeNull();
  });

  it("shows 'Run not found' when there is no error but data is missing", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders full run details and wires children with the right props on success", () => {
    const run = makeRun();
    const artifacts = [makeArtifact({ id: "a1", type: "Plan", payloadJson: {} })];
    const events = [makeEvent({ id: "e1" }), makeEvent({ id: "e2" })];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    // Header details
    expect(screen.getByText(run.id.slice(0, 8))).toBeDefined();
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("org/repo")).toBeDefined();
    expect(screen.getByText("feature/fix")).toBeDefined();
    expect(screen.getByText("PR #7")).toBeDefined();
    expect(screen.getByText("Linear")).toBeDefined();
    expect(screen.getByText("Cursor")).toBeDefined();
    expect(screen.getByText("Claude Code")).toBeDefined();
    expect(screen.getByText("Claude")).toBeDefined();
    expect(screen.getByTestId("state-badge").textContent).toBe("Implementing");

    // Children wiring
    expect(screen.getByTestId("workflow-stepper").textContent).toBe("Implementing:2");
    expect(screen.getByTestId("artifact-tabs").textContent).toBe("1");
    expect(screen.getByTestId("event-timeline").textContent).toBe("2");
    expect(screen.getByTestId("chat-panel").textContent).toBe("run-abcdef1234:1");
    expect(screen.getByTestId("action-bar-run-id").textContent).toBe(run.id);
    expect(screen.getByTestId("action-bar-state").textContent).toBe("Implementing");

    // No open-questions panel in this ordinary state
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("falls back to linearIssueIdentifier, then linearIssueId, when title is missing", () => {
    const run = makeRun({ linearIssueTitle: null });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    const { rerender } = render(<RunDetailPage />);
    expect(screen.getByText("ENG-42")).toBeDefined();

    const run2 = makeRun({ linearIssueTitle: null, linearIssueIdentifier: null });
    mockUseRun.mockReturnValue({
      data: { run: run2, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });
    rerender(<RunDetailPage />);
    expect(screen.getByText(run2.linearIssueId.slice(0, 8))).toBeDefined();
  });

  it("omits optional links when branchName/workingDirectory/prNumber/linearIssueUrl are absent", () => {
    const run = makeRun({
      branchName: null,
      prNumber: null,
      linearIssueUrl: null,
      workingDirectory: "",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.queryByText("Linear")).toBeNull();
    expect(screen.queryByText(/^PR #/)).toBeNull();
    expect(screen.queryByText("Cursor")).toBeNull();
    expect(screen.queryByText("Claude Code")).toBeNull();
    expect(screen.queryByText("Claude")).toBeNull();
  });

  it("shows the OpenQuestionsPanel with all open questions when state is HumanClarificationNeeded", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const questions = [
      makeQuestion({ id: "q1", requiredForExecution: true }),
      makeQuestion({ id: "q2", requiredForExecution: false }),
    ];
    const artifacts = [
      makeArtifact({ type: "Plan", payloadJson: { openQuestions: questions } }),
    ];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.getByTestId("open-questions-panel")).toBeDefined();
    expect(screen.getByTestId("oqp-count").textContent).toBe("2");
    expect(screen.getByTestId("oqp-readonly").textContent).toBe("false");
    expect(screen.getByTestId("oqp-run-state").textContent).toBe("HumanClarificationNeeded");
    // hasOptionalQuestions is based on *optional* questions, not all questions,
    // and is only surfaced via ActionBar — one optional question exists here.
    expect(screen.getByTestId("action-bar-has-optional").textContent).toBe("true");
  });

  it("does not show the OpenQuestionsPanel in HumanClarificationNeeded when there are no open questions", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const artifacts = [makeArtifact({ type: "Plan", payloadJson: {} })];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("shows the OpenQuestionsPanel with only optional questions when state is AwaitingPlanApproval", () => {
    const run = makeRun({ state: "AwaitingPlanApproval" });
    const questions = [
      makeQuestion({ id: "q1", requiredForExecution: true }),
      makeQuestion({ id: "q2", requiredForExecution: false }),
      makeQuestion({ id: "q3", requiredForExecution: false }),
    ];
    const artifacts = [
      makeArtifact({ type: "Plan", payloadJson: { openQuestions: questions } }),
    ];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.getByTestId("open-questions-panel")).toBeDefined();
    expect(screen.getByTestId("oqp-count").textContent).toBe("2");
    expect(screen.getByTestId("oqp-run-state").textContent).toBe("AwaitingPlanApproval");
    expect(screen.getByTestId("action-bar-has-optional").textContent).toBe("true");
  });

  it("does not show the OpenQuestionsPanel for other states even if open questions exist", () => {
    const run = makeRun({ state: "Implementing" });
    const questions = [makeQuestion({ id: "q1", requiredForExecution: false })];
    const artifacts = [
      makeArtifact({ type: "Plan", payloadJson: { openQuestions: questions } }),
    ];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
    // but ActionBar is still told there IS an optional question available
    expect(screen.getByTestId("action-bar-has-optional").textContent).toBe("true");
  });

  it("treats a missing Plan artifact as having no open questions", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const artifacts = [makeArtifact({ type: "Diff" })];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
    expect(screen.getByTestId("action-bar-has-optional").textContent).toBe("false");
  });

  it("calls refetch when OpenQuestionsPanel invokes onSubmitted", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const artifacts = [
      makeArtifact({
        type: "Plan",
        payloadJson: { openQuestions: [makeQuestion({ requiredForExecution: true })] },
      }),
    ];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    fireEvent.click(screen.getByText("oqp-submit"));
    expect(mockRunRefetch).toHaveBeenCalledTimes(1);
  });

  it("calls refetch when ActionBar invokes onAction", () => {
    const run = makeRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    fireEvent.click(screen.getByText("action-bar-action"));
    expect(mockRunRefetch).toHaveBeenCalledTimes(1);
  });

  it("scrolls the questions panel into view when ActionBar requests it", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const artifacts = [
      makeArtifact({
        type: "Plan",
        payloadJson: { openQuestions: [makeQuestion({ requiredForExecution: true })] },
      }),
    ];

    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    const scrollIntoViewMock = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    render(<RunDetailPage />);

    fireEvent.click(screen.getByText("action-bar-scroll"));

    expect(scrollIntoViewMock).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
  });

  it("does not throw when ActionBar requests a scroll but no questions panel is rendered", () => {
    const run = makeRun({ state: "Implementing" });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    const scrollIntoViewMock = vi.fn();
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    render(<RunDetailPage />);

    expect(() => fireEvent.click(screen.getByText("action-bar-scroll"))).not.toThrow();
    expect(scrollIntoViewMock).not.toHaveBeenCalled();
  });

  it("wires AgentOutputPanel from useActiveProcesses and DistilledSkillPanel from useRunSkills", () => {
    const run = makeRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });
    mockUseActiveProcesses.mockReturnValue({
      processes: [{ id: "p1" }],
      hasActive: true,
      output: "some output",
      activeProcessId: "p1",
    });
    mockUseRunSkills.mockReturnValue({
      data: {
        injectedSkills: [],
        distillationDecision: { shouldPersist: true } ,
        distilledSkill: { name: "my-skill" },
      },
      loading: true,
      error: "skill error",
    });

    render(<RunDetailPage />);

    expect(screen.getByTestId("agent-output-panel").textContent).toBe("1:some output");
    expect(screen.getByTestId("dsp-skill").textContent).toBe("my-skill");
    expect(screen.getByTestId("dsp-decision").textContent).toBe("has-decision");
    expect(screen.getByTestId("dsp-loading").textContent).toBe("true");
    expect(screen.getByTestId("dsp-error").textContent).toBe("skill error");
  });

  it("passes null distilledSkill/distillationDecision to DistilledSkillPanel when useRunSkills has no data", () => {
    const run = makeRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null });

    render(<RunDetailPage />);

    expect(screen.getByTestId("dsp-skill").textContent).toBe("none");
    expect(screen.getByTestId("dsp-decision").textContent).toBe("no-decision");
  });

  it("passes the route id from useParams to useRun, useRunSkills, and useActiveProcesses", () => {
    mockUseParams.mockReturnValue({ id: "specific-run-id" });
    const run = makeRun({ id: "specific-run-id" });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: mockRunRefetch,
    });

    render(<RunDetailPage />);

    expect(mockUseRun).toHaveBeenCalledWith("specific-run-id");
    expect(mockUseRunSkills).toHaveBeenCalledWith("specific-run-id");
    expect(mockUseActiveProcesses).toHaveBeenCalledWith("specific-run-id");
  });
});
