import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

const useRunMock = vi.fn();
const useRunSkillsMock = vi.fn();
const useActiveProcessesMock = vi.fn();

vi.mock("@/hooks/useRun.ts", () => ({ useRun: (...args: unknown[]) => useRunMock(...args) }));
vi.mock("@/hooks/useRunSkills.ts", () => ({
  useRunSkills: (...args: unknown[]) => useRunSkillsMock(...args),
}));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: (...args: unknown[]) => useActiveProcessesMock(...args),
}));

vi.mock("@/components/StateBadge.tsx", () => ({
  StateBadge: ({ state }: { state: string }) => <span>StateBadge:{state}</span>,
}));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: ({ currentState }: { currentState: string }) => (
    <div>WorkflowStepper:{currentState}</div>
  ),
}));
vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: ({ artifacts }: { artifacts: Artifact[] }) => (
    <div>ArtifactTabs:{artifacts.length}</div>
  ),
}));
vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: ({ output }: { output: string }) => <div>AgentOutputPanel:{output}</div>,
}));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: ({ events }: { events: RunEventRecord[] }) => (
    <div>EventTimeline:{events.length}</div>
  ),
}));
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: ({
    onScrollToQuestions,
  }: {
    onScrollToQuestions?: () => void;
  }) => <button onClick={onScrollToQuestions}>action-bar-scroll</button>,
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({ questions }: { questions: Array<{ id: string }> }) => (
    <div>OpenQuestionsPanel:{questions.map((q) => q.id).join(",")}</div>
  ),
}));
vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: () => <div>ChatPanel</div>,
}));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: () => <div>DistilledSkillPanel</div>,
}));

import { RunDetailPage } from "./RunDetailPage.tsx";

function makeRun(overrides: Partial<Run>): Run {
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

function renderPage(path = "/runs/run-1") {
  return render(
    <MemoryRouter initialEntries={[path]}>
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
    });
    useActiveProcessesMock.mockReturnValue({ processes: [], output: "" });
  });

  it("shows a loading indicator while the run is loading", () => {
    useRunMock.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Loading run...")).toBeDefined();
  });

  it("shows an error message when the run fetch fails", () => {
    useRunMock.mockReturnValue({
      data: null,
      loading: false,
      error: "Run not found",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("shows a generic 'Run not found' message when there's no error but also no data", () => {
    useRunMock.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders the run header, workflow stepper, artifacts, and events once loaded", () => {
    useRunMock.mockReturnValue({
      data: { run: makeRun({}), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByText("Fix the bug")).toBeDefined();
    expect(screen.getByText("acme/widgets")).toBeDefined();
    expect(screen.getByText("StateBadge:Implementing")).toBeDefined();
    expect(screen.getByText("WorkflowStepper:Implementing")).toBeDefined();
    expect(screen.getByText("ArtifactTabs:0")).toBeDefined();
    expect(screen.getByText("EventTimeline:0")).toBeDefined();
    expect(screen.getByText("ChatPanel")).toBeDefined();
    expect(screen.getByText("DistilledSkillPanel")).toBeDefined();
  });

  it("falls back to the issue identifier or truncated id when there's no title", () => {
    useRunMock.mockReturnValue({
      data: {
        run: makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueId: "abcdefgh1234" }),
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

  it("renders the Linear issue link only when linearIssueUrl is present", () => {
    useRunMock.mockReturnValue({
      data: { run: makeRun({ linearIssueUrl: "https://linear.app/x" }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByRole("link", { name: /Linear/i })).toBeDefined();
  });

  it("renders the branch name, PR link, Cursor, Claude Code, and Claude links when applicable fields are set", () => {
    useRunMock.mockReturnValue({
      data: {
        run: makeRun({ branchName: "feature/x", prNumber: 7, workingDirectory: "/tmp/work" }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("feature/x")).toBeDefined();
    expect(screen.getByRole("link", { name: /PR #7/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /Cursor/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /Claude Code/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /^Claude$/i })).toBeDefined();
  });

  it("does not render branch/PR/editor links when branchName is absent", () => {
    useRunMock.mockReturnValue({
      data: { run: makeRun({ branchName: null, prNumber: null }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByRole("link", { name: /Cursor/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /PR #/i })).toBeNull();
  });

  it("shows the required open-questions panel prominently for HumanClarificationNeeded", () => {
    const planArtifact: Artifact = {
      id: "a1",
      runId: "run-1",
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
    };
    useRunMock.mockReturnValue({
      data: {
        run: makeRun({ state: "HumanClarificationNeeded" }),
        artifacts: [planArtifact],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("OpenQuestionsPanel:q1,q2")).toBeDefined();
  });

  it("shows only optional questions in the secondary panel for AwaitingPlanApproval", () => {
    const planArtifact: Artifact = {
      id: "a1",
      runId: "run-1",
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
    };
    useRunMock.mockReturnValue({
      data: {
        run: makeRun({ state: "AwaitingPlanApproval" }),
        artifacts: [planArtifact],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("OpenQuestionsPanel:q2")).toBeDefined();
  });

  it("does not show an open-questions panel when there is no Plan artifact", () => {
    useRunMock.mockReturnValue({
      data: { run: makeRun({ state: "HumanClarificationNeeded" }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByText(/OpenQuestionsPanel/)).toBeNull();
  });

  it("scrolls to the questions panel when the ActionBar requests it", async () => {
    const scrollIntoViewMock = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    const planArtifact: Artifact = {
      id: "a1",
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: {
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
      },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    };
    useRunMock.mockReturnValue({
      data: {
        run: makeRun({ state: "HumanClarificationNeeded" }),
        artifacts: [planArtifact],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    await userEvent.click(screen.getByText("action-bar-scroll"));
    expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("passes active-process output through to AgentOutputPanel", () => {
    useActiveProcessesMock.mockReturnValue({ processes: [], output: "agent output text" });
    useRunMock.mockReturnValue({
      data: { run: makeRun({}), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("AgentOutputPanel:agent output text")).toBeDefined();
  });
});
