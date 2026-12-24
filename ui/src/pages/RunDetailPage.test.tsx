import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

const mockUseRun = vi.fn();
const mockUseRunSkills = vi.fn();
const mockUseActiveProcesses = vi.fn();

vi.mock("@/hooks/useRun.ts", () => ({ useRun: () => mockUseRun() }));
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: () => mockUseRunSkills() }));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: () => mockUseActiveProcesses(),
}));

vi.mock("@/components/StateBadge.tsx", () => ({ StateBadge: () => <div>StateBadge</div> }));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: () => <div>WorkflowStepper</div>,
}));
vi.mock("@/components/ArtifactTabs.tsx", () => ({ ArtifactTabs: () => <div>ArtifactTabs</div> }));
vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: () => <div>AgentOutputPanel</div>,
}));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: () => <div>EventTimeline</div>,
}));
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: ({ onScrollToQuestions }: { onScrollToQuestions?: () => void }) => (
    <div>
      ActionBar
      <button onClick={onScrollToQuestions}>Simulate Scroll To Questions</button>
    </div>
  ),
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({ questions }: { questions: unknown[] }) => (
    <div>OpenQuestionsPanel:{questions.length}</div>
  ),
}));
vi.mock("@/components/ChatPanel.tsx", () => ({ ChatPanel: () => <div>ChatPanel</div> }));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: () => <div>DistilledSkillPanel</div>,
}));

import { RunDetailPage } from "./RunDetailPage.tsx";

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "i1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: "https://linear.app/x",
    repo: "org/repo",
    branchName: "feature/x",
    prNumber: 5,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderPage(id = "run-1") {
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
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null });
    mockUseActiveProcesses.mockReturnValue({ processes: [], output: "" });
  });

  it("shows a loading indicator while the run is loading", () => {
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText(/loading run/i)).toBeDefined();
  });

  it("shows an error message when the run failed to load", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: false,
      error: "Run not found",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("shows a generic 'Run not found' message when there's no error but no data either", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders the run header details and child panels once loaded", () => {
    mockUseRun.mockReturnValue({
      data: { run: run(), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("org/repo")).toBeDefined();
    expect(screen.getByText("feature/x")).toBeDefined();
    expect(screen.getByText(/PR #5/)).toBeDefined();
    expect(screen.getByText("ArtifactTabs")).toBeDefined();
    expect(screen.getByText("ChatPanel")).toBeDefined();
    expect(screen.getByText("DistilledSkillPanel")).toBeDefined();
  });

  it("falls back to the identifier when there is no issue title", () => {
    mockUseRun.mockReturnValue({
      data: { run: run({ linearIssueTitle: null, linearIssueIdentifier: "ENG-99" }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("ENG-99")).toBeDefined();
  });

  it("falls all the way back to a truncated linearIssueId when neither title nor identifier is set", () => {
    mockUseRun.mockReturnValue({
      data: {
        run: run({
          linearIssueTitle: null,
          linearIssueIdentifier: null,
          linearIssueId: "zzzzzzzz-9999",
        }),
        artifacts: [],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("zzzzzzzz")).toBeDefined();
  });

  it("shows the required open questions panel prominently for HumanClarificationNeeded", () => {
    const planArtifact: Artifact = {
      id: "a1",
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "A?", requiredForExecution: true },
          { id: "q2", question: "B?", requiredForExecution: false },
        ],
      },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    };
    mockUseRun.mockReturnValue({
      data: {
        run: run({ state: "HumanClarificationNeeded" }),
        artifacts: [planArtifact],
        events: [] as RunEventRecord[],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    // Both required and optional questions are shown for HumanClarificationNeeded
    expect(screen.getByText("OpenQuestionsPanel:2")).toBeDefined();
  });

  it("shows only optional questions in the secondary panel for AwaitingPlanApproval", () => {
    const planArtifact: Artifact = {
      id: "a1",
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "A?", requiredForExecution: true },
          { id: "q2", question: "B?", requiredForExecution: false },
        ],
      },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    };
    mockUseRun.mockReturnValue({
      data: {
        run: run({ state: "AwaitingPlanApproval" }),
        artifacts: [planArtifact],
        events: [],
      },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("OpenQuestionsPanel:1")).toBeDefined();
  });

  it("scrolls the questions panel into view when the action bar requests it", async () => {
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
    window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const planArtifact: Artifact = {
        id: "a1",
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [{ id: "q1", question: "A?", requiredForExecution: true }],
        },
        rawText: "",
        createdAt: "2024-01-01T00:00:00Z",
      };
      mockUseRun.mockReturnValue({
        data: {
          run: run({ state: "HumanClarificationNeeded" }),
          artifacts: [planArtifact],
          events: [],
        },
        loading: false,
        error: null,
        refetch: vi.fn(),
      });
      renderPage();

      await userEvent.click(screen.getByRole("button", { name: /simulate scroll to questions/i }));
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    } finally {
      window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("does not render an open questions panel when there are no open questions", () => {
    mockUseRun.mockReturnValue({
      data: { run: run({ state: "AwaitingPlanApproval" }), artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByText(/OpenQuestionsPanel/)).toBeNull();
  });
});
