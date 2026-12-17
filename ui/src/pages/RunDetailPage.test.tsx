import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

const mockUseRun = vi.fn();
vi.mock("@/hooks/useRun.ts", () => ({ useRun: (id: string) => mockUseRun(id) }));

const mockUseRunSkills = vi.fn();
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: (id: string) => mockUseRunSkills(id) }));

const mockUseActiveProcesses = vi.fn();
vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: (id: string) => mockUseActiveProcesses(id),
}));

vi.mock("@/components/StateBadge.tsx", () => ({
  StateBadge: ({ state }: { state: string }) => <span data-testid="state-badge">{state}</span>,
}));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: () => <div data-testid="workflow-stepper" />,
}));
vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: () => <div data-testid="artifact-tabs" />,
}));
vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: () => <div data-testid="agent-output-panel" />,
}));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: () => <div data-testid="event-timeline" />,
}));
const mockActionBar = vi.fn();
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: (props: { onScrollToQuestions: () => void }) => {
    mockActionBar(props);
    return <div data-testid="action-bar" />;
  },
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({ questions }: { questions: unknown[] }) => (
    <div data-testid="open-questions-panel">{questions.length}</div>
  ),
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
    id: "run-1234-5678",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: "https://linear.app/issue/ENG-1",
    repo: "acme/widgets",
    branchName: "feature/fix",
    prNumber: 42,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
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
  return render(
    <MemoryRouter initialEntries={["/runs/run-1234-5678"]}>
      <Routes>
        <Route path="/runs/:id" element={<RunDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockUseRunSkills.mockReturnValue({
    data: { injectedSkills: [], distillationDecision: null, distilledSkill: null },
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

describe("RunDetailPage – loading/error states", () => {
  it("shows a loading indicator while the run is loading", () => {
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    render(
      <MemoryRouter initialEntries={["/runs/run-1"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText(/Loading run/)).toBeDefined();
  });

  it("shows the error message when the hook reports an error", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: "boom", refetch: vi.fn() });
    render(
      <MemoryRouter initialEntries={["/runs/run-1"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("boom")).toBeDefined();
  });

  it("shows 'Run not found' when there is no error but also no data", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    render(
      <MemoryRouter initialEntries={["/runs/run-1"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("Run not found")).toBeDefined();
  });
});

describe("RunDetailPage – header rendering", () => {
  it("renders the run id, issue, repo, branch, state and created timestamp", () => {
    renderPage(makeRun());
    expect(screen.getByText("run-1234")).toBeDefined();
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/widgets")).toBeDefined();
    expect(screen.getByText("feature/fix")).toBeDefined();
    expect(screen.getByTestId("state-badge").textContent).toBe("Implementing");
    expect(screen.getByText(/Created/)).toBeDefined();
  });

  it("falls back to the linear issue identifier when no title is present", () => {
    renderPage(makeRun({ linearIssueTitle: null }));
    expect(screen.getByText("ENG-1")).toBeDefined();
  });

  it("falls back to a slice of the issue id when neither title nor identifier are present", () => {
    renderPage(
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueId: "abcdefgh12345" }),
    );
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("renders a Linear external link when linearIssueUrl is present", () => {
    renderPage(makeRun());
    const link = screen.getByTitle("Open in Linear");
    expect(link.getAttribute("href")).toBe("https://linear.app/issue/ENG-1");
  });

  it("renders a GitHub PR link with the correct href when prNumber is present", () => {
    renderPage(makeRun());
    const link = screen.getByTitle("Open PR on GitHub");
    expect(link.getAttribute("href")).toBe("https://github.com/acme/widgets/pull/42");
  });

  it("does not render a PR link when prNumber is null", () => {
    renderPage(makeRun({ prNumber: null }));
    expect(screen.queryByTitle("Open PR on GitHub")).toBeNull();
  });

  it("renders Cursor/Claude Code/Claude links with properly-encoded workingDirectory", () => {
    renderPage(makeRun({ workingDirectory: "/tmp/has space" }));
    expect(screen.getByTitle("Open in Cursor").getAttribute("href")).toBe(
      "cursor://file/tmp/has space",
    );
    expect(screen.getByTitle("Open Claude Code session in this run's worktree").getAttribute("href")).toBe(
      "claude-cli://open?cwd=" + encodeURIComponent("/tmp/has space"),
    );
    expect(
      screen.getByTitle("Open Claude Desktop (Code) in this run's worktree").getAttribute("href"),
    ).toBe("claude://code/new?folder=" + encodeURIComponent("/tmp/has space"));
  });

  it("does not render worktree links when branchName is absent", () => {
    renderPage(makeRun({ branchName: null }));
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
  });
});

describe("RunDetailPage – open questions panel", () => {
  it("renders the full open-questions panel for HumanClarificationNeeded with open questions on the plan", () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-1234-5678",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "A?", requiredForExecution: true },
            { id: "q2", question: "B?", requiredForExecution: false },
          ],
        },
        rawText: "",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    renderPage(makeRun({ state: "HumanClarificationNeeded" }), artifacts);
    expect(screen.getByTestId("open-questions-panel").textContent).toBe("2");
  });

  it("does not render the open-questions panel when there are none", () => {
    renderPage(makeRun({ state: "HumanClarificationNeeded" }));
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("renders only the optional questions for AwaitingPlanApproval", () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-1234-5678",
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "A?", requiredForExecution: true },
            { id: "q2", question: "B?", requiredForExecution: false },
          ],
        },
        rawText: "",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    renderPage(makeRun({ state: "AwaitingPlanApproval" }), artifacts);
    expect(screen.getByTestId("open-questions-panel").textContent).toBe("1");
  });

  it("does not render any open-questions panel for a state like Done", () => {
    renderPage(makeRun({ state: "Done" }));
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });
});

describe("RunDetailPage – scroll-to-questions wiring", () => {
  it("scrolls the questions container into view when ActionBar's onScrollToQuestions fires", () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-1234-5678",
        type: "Plan",
        version: 1,
        payloadJson: { openQuestions: [{ id: "q1", question: "A?", requiredForExecution: true }] },
        rawText: "",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    renderPage(makeRun({ state: "HumanClarificationNeeded" }), artifacts);

    const scrollIntoView = vi.fn();
    const container = screen.getByTestId("open-questions-panel").parentElement!;
    container.scrollIntoView = scrollIntoView;

    const onScrollToQuestions = mockActionBar.mock.calls.at(-1)![0].onScrollToQuestions;
    act(() => {
      onScrollToQuestions();
    });

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("passes hasOptionalQuestions=true to ActionBar when optional questions exist", () => {
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: "run-1234-5678",
        type: "Plan",
        version: 1,
        payloadJson: { openQuestions: [{ id: "q1", question: "A?", requiredForExecution: false }] },
        rawText: "",
        createdAt: "2026-01-01T00:00:00Z",
      },
    ];
    renderPage(makeRun({ state: "AwaitingPlanApproval" }), artifacts);
    expect(mockActionBar.mock.calls.at(-1)![0].hasOptionalQuestions).toBe(true);
  });

  it("passes hasOptionalQuestions=false to ActionBar when there are none", () => {
    renderPage(makeRun({ state: "Done" }));
    expect(mockActionBar.mock.calls.at(-1)![0].hasOptionalQuestions).toBe(false);
  });
});
