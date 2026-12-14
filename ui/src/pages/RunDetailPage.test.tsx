import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

const useRunMock = vi.fn();
vi.mock("@/hooks/useRun.ts", () => ({ useRun: (id: string) => useRunMock(id) }));

const useRunSkillsMock = vi.fn();
vi.mock("@/hooks/useRunSkills.ts", () => ({
  useRunSkills: (id: string) => useRunSkillsMock(id),
}));

const useActiveProcessesMock = vi.fn();
vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: (id: string) => useActiveProcessesMock(id),
}));

vi.mock("@/components/StateBadge.tsx", () => ({
  StateBadge: ({ state }: { state: string }) => <div data-testid="state-badge">{state}</div>,
}));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: () => <div data-testid="workflow-stepper" />,
}));
const artifactTabsSpy = vi.fn();
vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: (props: { artifacts: Artifact[] }) => {
    artifactTabsSpy(props);
    return <div data-testid="artifact-tabs" />;
  },
}));
vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: () => <div data-testid="agent-output-panel" />,
}));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: () => <div data-testid="event-timeline" />,
}));
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: () => <div data-testid="action-bar" />,
}));
const openQuestionsSpy = vi.fn();
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: (props: unknown) => {
    openQuestionsSpy(props);
    return <div data-testid="open-questions-panel" />;
  },
}));
vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: () => <div data-testid="chat-panel" />,
}));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: () => <div data-testid="distilled-skill-panel" />,
}));

import { RunDetailPage } from "./RunDetailPage.tsx";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "li-1",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: "https://linear.app/x/issue/ENG-42",
    repo: "org/repo",
    branchName: "feature/x",
    prNumber: 7,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  } as unknown as Run;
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

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRunSkillsMock.mockReturnValue({
      data: null,
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    useActiveProcessesMock.mockReturnValue({ processes: [], output: "" });
  });

  it("shows a loading indicator while the run is loading", () => {
    useRunMock.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    renderAt();
    expect(screen.getByText(/Loading run/i)).toBeDefined();
  });

  it("shows an error message when the fetch fails", () => {
    useRunMock.mockReturnValue({
      data: null,
      loading: false,
      error: "boom",
      refetch: vi.fn(),
    });
    renderAt();
    expect(screen.getByText("boom")).toBeDefined();
  });

  it("shows 'Run not found' when there is no error but also no data", () => {
    useRunMock.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    renderAt();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders run metadata, optional PR/branch links and composed panels once loaded", () => {
    const run = makeRun();
    useRunMock.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderAt();

    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText(/PR #7/)).toBeDefined();
    expect(screen.getByText("feature/x")).toBeDefined();
    expect(screen.getByTestId("state-badge").textContent).toBe("Implementing");
    expect(screen.getByTestId("workflow-stepper")).toBeDefined();
    expect(screen.getByTestId("agent-output-panel")).toBeDefined();
    expect(screen.getByTestId("chat-panel")).toBeDefined();
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("omits PR/branch/cursor links when the run has none", () => {
    const run = makeRun({ branchName: null, prNumber: null, linearIssueUrl: null } as never);
    useRunMock.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderAt();
    expect(screen.queryByText(/PR #/)).toBeNull();
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("shows required open questions prominently when HumanClarificationNeeded", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const planArtifact: Artifact = {
      id: "a1",
      runId: run.id,
      type: "Plan",
      version: 1,
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "Which env?", requiredForExecution: true },
        ],
      },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    } as unknown as Artifact;
    useRunMock.mockReturnValue({
      data: { run, artifacts: [planArtifact], events: [] as RunEventRecord[] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderAt();

    expect(screen.getByTestId("open-questions-panel")).toBeDefined();
    const props = openQuestionsSpy.mock.calls.at(-1)![0] as { questions: unknown[] };
    expect(props.questions).toHaveLength(1);
  });

  it("shows only optional questions in the secondary panel when AwaitingPlanApproval", () => {
    const run = makeRun({ state: "AwaitingPlanApproval" });
    const planArtifact: Artifact = {
      id: "a1",
      runId: run.id,
      type: "Plan",
      version: 1,
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "Required?", requiredForExecution: true },
          { id: "q2", question: "Optional?", requiredForExecution: false },
        ],
      },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    } as unknown as Artifact;
    useRunMock.mockReturnValue({
      data: { run, artifacts: [planArtifact], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderAt();

    expect(screen.getByTestId("open-questions-panel")).toBeDefined();
    const props = openQuestionsSpy.mock.calls.at(-1)![0] as { questions: { id: string }[] };
    expect(props.questions).toHaveLength(1);
    expect(props.questions[0].id).toBe("q2");
  });

  it("passes all artifacts through to ArtifactTabs untouched", () => {
    const run = makeRun();
    const artifacts: Artifact[] = [
      { id: "a1", runId: run.id, type: "Diff", version: 1, payloadJson: {}, rawText: "", createdAt: "2024-01-01T00:00:00Z" } as unknown as Artifact,
    ];
    useRunMock.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderAt();
    const props = artifactTabsSpy.mock.calls.at(-1)![0] as { artifacts: Artifact[] };
    expect(props.artifacts).toHaveLength(1);
  });
});
