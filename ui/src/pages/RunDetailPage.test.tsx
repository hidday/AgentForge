import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

vi.mock("@/hooks/useRun.ts", () => ({ useRun: vi.fn() }));
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: vi.fn() }));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({ useActiveProcesses: vi.fn() }));

vi.mock("@/components/StateBadge.tsx", () => ({
  StateBadge: ({ state }: { state: string }) => <span data-testid="state-badge">{state}</span>,
}));
vi.mock("@/components/WorkflowStepper.tsx", () => ({
  WorkflowStepper: ({ currentState }: { currentState: string }) => (
    <div data-testid="workflow-stepper">{currentState}</div>
  ),
}));
vi.mock("@/components/ArtifactTabs.tsx", () => ({
  ArtifactTabs: ({ artifacts }: { artifacts: Artifact[] }) => (
    <div data-testid="artifact-tabs">{artifacts.length}</div>
  ),
}));
vi.mock("@/components/AgentOutputPanel.tsx", () => ({
  AgentOutputPanel: ({ output }: { output: string }) => (
    <div data-testid="agent-output-panel">{output}</div>
  ),
}));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: ({ events }: { events: RunEventRecord[] }) => (
    <div data-testid="event-timeline">{events.length}</div>
  ),
}));
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: ({
    state,
    hasOptionalQuestions,
    onScrollToQuestions,
  }: {
    state: string;
    hasOptionalQuestions?: boolean;
    onScrollToQuestions?: () => void;
  }) => (
    <div data-testid="action-bar" data-has-optional={String(!!hasOptionalQuestions)}>
      {state}
      <button onClick={onScrollToQuestions}>scroll-to-questions</button>
    </div>
  ),
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({
    questions,
    readOnly,
  }: {
    questions: { id: string }[];
    readOnly?: boolean;
  }) => (
    <div data-testid="open-questions-panel" data-readonly={String(!!readOnly)}>
      {questions.map((q) => q.id).join(",")}
    </div>
  ),
}));
vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: ({ runId }: { runId: string }) => <div data-testid="chat-panel">{runId}</div>,
}));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: ({ loading, error }: { loading?: boolean; error?: string | null }) => (
    <div data-testid="distilled-skill-panel">{loading ? "loading" : error ?? "ready"}</div>
  ),
}));

import { useRun } from "@/hooks/useRun.ts";
import { useRunSkills } from "@/hooks/useRunSkills.ts";
import { useActiveProcesses } from "@/hooks/useActiveProcesses.ts";
import { RunDetailPage } from "./RunDetailPage";

const mockUseRun = useRun as unknown as ReturnType<typeof vi.fn>;
const mockUseRunSkills = useRunSkills as unknown as ReturnType<typeof vi.fn>;
const mockUseActiveProcesses = useActiveProcesses as unknown as ReturnType<typeof vi.fn>;

function baseRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-12345678",
    linearIssueId: "issue-12345678",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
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
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderPage() {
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
  });

  it("shows a loading indicator while the run is loading", () => {
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText(/loading run/i)).toBeDefined();
  });

  it("shows the error message when the fetch failed", () => {
    mockUseRun.mockReturnValue({
      data: null,
      loading: false,
      error: "network error",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("network error")).toBeDefined();
  });

  it("shows a fallback 'Run not found' message when there's no error but also no data", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("renders run header details: id, repo, state badge and created date", () => {
    const run = baseRun({ linearIssueIdentifier: "ENG-42" });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByText(run.id.slice(0, 8))).toBeDefined();
    expect(screen.getByText("ENG-42")).toBeDefined();
    expect(screen.getByText("org/repo")).toBeDefined();
    expect(screen.getByTestId("state-badge").textContent).toBe("Implementing");
    expect(screen.getByText(/created/i).textContent).toMatch(/Created/);
  });

  it("falls back from issue title, to identifier, to a truncated issue id", () => {
    const run = baseRun({
      linearIssueTitle: null,
      linearIssueIdentifier: null,
      linearIssueId: "abcdefgh-ijkl",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("prefers the issue title over identifier and raw id when present", () => {
    const run = baseRun({
      linearIssueTitle: "Fix the thing",
      linearIssueIdentifier: "ENG-1",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.queryByText("ENG-1")).toBeNull();
  });

  it("does not render the Linear link, branch, PR link, or editor links when absent", () => {
    const run = baseRun({
      linearIssueUrl: null,
      branchName: null,
      prNumber: null,
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
    expect(screen.queryByTitle("Open PR on GitHub")).toBeNull();
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
    expect(screen.queryByTitle("Open Claude Code session in this run's worktree")).toBeNull();
    expect(screen.queryByTitle("Open Claude Desktop (Code) in this run's worktree")).toBeNull();
  });

  it("renders the Linear link, branch, PR link, and editor links when all are present", () => {
    const run = baseRun({
      linearIssueUrl: "https://linear.app/issue/ENG-1",
      branchName: "feature/x",
      prNumber: 42,
      workingDirectory: "/tmp/work",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    const linearLink = screen.getByTitle("Open in Linear") as HTMLAnchorElement;
    expect(linearLink.href).toBe("https://linear.app/issue/ENG-1");

    expect(screen.getByText("feature/x")).toBeDefined();

    const prLink = screen.getByTitle("Open PR on GitHub") as HTMLAnchorElement;
    expect(prLink.href).toBe("https://github.com/org/repo/pull/42");
    expect(screen.getByText("PR #42")).toBeDefined();

    const cursorLink = screen.getByTitle("Open in Cursor") as HTMLAnchorElement;
    expect(cursorLink.href).toBe("cursor://file/tmp/work");

    const claudeCliLink = screen.getByTitle(
      "Open Claude Code session in this run's worktree",
    ) as HTMLAnchorElement;
    expect(claudeCliLink.href).toContain("claude-cli://open?cwd=");

    const claudeDesktopLink = screen.getByTitle(
      "Open Claude Desktop (Code) in this run's worktree",
    ) as HTMLAnchorElement;
    expect(claudeDesktopLink.href).toContain("claude://code/new?folder=");
  });

  it("passes artifacts and events through to ArtifactTabs and EventTimeline", () => {
    const run = baseRun();
    const artifacts: Artifact[] = [
      { id: "a1", runId: run.id, type: "Plan", version: 1, payloadJson: {}, rawText: "", createdAt: "" },
    ];
    const events: RunEventRecord[] = [
      { id: "e1", runId: run.id, eventType: "RUN_REQUESTED", source: "system", payloadJson: {}, createdAt: "" },
    ];
    mockUseRun.mockReturnValue({
      data: { run, artifacts, events },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByTestId("artifact-tabs").textContent).toBe("1");
    expect(screen.getByTestId("event-timeline").textContent).toBe("1");
  });

  it("shows the OpenQuestionsPanel with all open questions when state is HumanClarificationNeeded", () => {
    const run = baseRun({ state: "HumanClarificationNeeded" });
    const artifacts: Artifact[] = [
      {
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
        createdAt: "",
      },
    ];
    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    const panel = screen.getByTestId("open-questions-panel");
    expect(panel.textContent).toBe("q1,q2");
    expect(panel.getAttribute("data-readonly")).toBe("false");
    // hasOptionalQuestions is derived from the Plan artifact's non-required
    // questions regardless of run state, so it's true here because q2 isn't
    // required — only the *rendering* of the optional panel is state-gated.
    expect(screen.getByTestId("action-bar").getAttribute("data-has-optional")).toBe("true");
  });

  it("does not show the HumanClarificationNeeded panel when there are no open questions", () => {
    const run = baseRun({ state: "HumanClarificationNeeded" });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("shows only optional questions in a collapsible panel when state is AwaitingPlanApproval", () => {
    const run = baseRun({ state: "AwaitingPlanApproval" });
    const artifacts: Artifact[] = [
      {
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
        createdAt: "",
      },
    ];
    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    const panel = screen.getByTestId("open-questions-panel");
    expect(panel.textContent).toBe("q2");
    expect(screen.getByTestId("action-bar").getAttribute("data-has-optional")).toBe("true");
  });

  it("does not use the Plan artifact's open questions when the run is in an unrelated state", () => {
    const run = baseRun({ state: "Implementing" });
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
        },
        rawText: "",
        createdAt: "",
      },
    ];
    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("handles a Plan artifact with no openQuestions field gracefully", () => {
    const run = baseRun({ state: "AwaitingPlanApproval" });
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {},
        rawText: "",
        createdAt: "",
      },
    ];
    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
    expect(screen.getByTestId("action-bar").getAttribute("data-has-optional")).toBe("false");
  });

  it("scrolls the questions panel into view when the ActionBar requests it", async () => {
    const run = baseRun({ state: "HumanClarificationNeeded" });
    const artifacts: Artifact[] = [
      {
        id: "a1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
        },
        rawText: "",
        createdAt: "",
      },
    ];
    mockUseRun.mockReturnValue({
      data: { run, artifacts, events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    const scrollSpy = vi.fn();
    // jsdom does not implement scrollIntoView
    Element.prototype.scrollIntoView = scrollSpy;

    const { default: userEvent } = await import("@testing-library/user-event");
    await userEvent.click(screen.getByText("scroll-to-questions"));
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("passes the active process output through to AgentOutputPanel", () => {
    const run = baseRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "build output here",
      activeProcessId: null,
    });
    renderPage();
    expect(screen.getByTestId("agent-output-panel").textContent).toBe("build output here");
  });

  it("passes loading and error state from useRunSkills to DistilledSkillPanel", () => {
    const run = baseRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseRunSkills.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByTestId("distilled-skill-panel").textContent).toBe("loading");
  });

  it("renders the ChatPanel with the run's id", () => {
    const run = baseRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByTestId("chat-panel").textContent).toBe(run.id);
  });
});
