import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

vi.mock("@/hooks/useRun.ts", () => ({ useRun: vi.fn() }));
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: vi.fn() }));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({ useActiveProcesses: vi.fn() }));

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
vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: () => <div data-testid="chat-panel" />,
}));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: () => <div data-testid="distilled-skill-panel" />,
}));
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: ({ onScrollToQuestions }: { onScrollToQuestions?: () => void }) => (
    <button onClick={onScrollToQuestions}>scroll-to-questions</button>
  ),
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({ questions }: { questions: Array<{ id: string }> }) => (
    <div data-testid="open-questions-panel">{questions.length}</div>
  ),
}));

import { RunDetailPage } from "./RunDetailPage.tsx";
import { useRun } from "@/hooks/useRun.ts";
import { useRunSkills } from "@/hooks/useRunSkills.ts";
import { useActiveProcesses } from "@/hooks/useActiveProcesses.ts";

const mockUseRun = useRun as unknown as ReturnType<typeof vi.fn>;
const mockUseRunSkills = useRunSkills as unknown as ReturnType<typeof vi.fn>;
const mockUseActiveProcesses = useActiveProcesses as unknown as ReturnType<typeof vi.fn>;

function makeRun(overrides: Partial<Run> = {}): Run {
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
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderPage(data: { run: Run; artifacts: Artifact[]; events: RunEventRecord[] } | null) {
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
  mockUseRun.mockReturnValue({
    data,
    loading: false,
    error: data ? null : "Run not found",
    refetch: vi.fn(),
  });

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
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    mockUseRunSkills.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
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

  it("shows the error message when the fetch failed", () => {
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "",
      activeProcessId: null,
    });
    mockUseRun.mockReturnValue({ data: null, loading: false, error: "network down", refetch: vi.fn() });
    render(
      <MemoryRouter initialEntries={["/runs/run-1"]}>
        <Routes>
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByText("network down")).toBeDefined();
  });

  it("falls back to 'Run not found' when data is missing but no error message was set", () => {
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "",
      activeProcessId: null,
    });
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

  it("renders the run header with id, repo, and state badge once loaded", () => {
    renderPage({ run: makeRun(), artifacts: [], events: [] });
    expect(screen.getByText("run-1234")).toBeDefined();
    expect(screen.getByText("org/repo")).toBeDefined();
    expect(screen.getByTestId("state-badge").textContent).toBe("Implementing");
  });

  it("shows the issue title when present", () => {
    renderPage({ run: makeRun({ linearIssueTitle: "Fix the thing" }), artifacts: [], events: [] });
    expect(screen.getByText("Fix the thing")).toBeDefined();
  });

  it("falls back to the issue identifier when there is no title", () => {
    renderPage({ run: makeRun({ linearIssueIdentifier: "ENG-7" }), artifacts: [], events: [] });
    expect(screen.getByText("ENG-7")).toBeDefined();
  });

  it("falls back to a truncated issue id when there is no title or identifier", () => {
    renderPage({ run: makeRun({ linearIssueId: "abcdefgh1234" }), artifacts: [], events: [] });
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("shows a Linear link only when linearIssueUrl is present", () => {
    renderPage({
      run: makeRun({ linearIssueUrl: "https://linear.app/issue/1" }),
      artifacts: [],
      events: [],
    });
    expect(screen.getByRole("link", { name: /linear/i })).toBeDefined();
  });

  it("does not show a Linear link when linearIssueUrl is absent", () => {
    renderPage({ run: makeRun(), artifacts: [], events: [] });
    expect(screen.queryByRole("link", { name: /linear/i })).toBeNull();
  });

  it("shows branch/PR/editor links only when branchName (and workingDirectory) are set", () => {
    renderPage({
      run: makeRun({ branchName: "ai/run-1", prNumber: 42, workingDirectory: "/work" }),
      artifacts: [],
      events: [],
    });
    expect(screen.getByText("ai/run-1")).toBeDefined();
    expect(screen.getByRole("link", { name: /pr #42/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /cursor/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /claude code/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /^claude$/i })).toBeDefined();
  });

  it("hides branch/PR/editor links when there is no branch", () => {
    renderPage({ run: makeRun({ branchName: null, prNumber: null }), artifacts: [], events: [] });
    expect(screen.queryByRole("link", { name: /pr #/i })).toBeNull();
    expect(screen.queryByRole("link", { name: /cursor/i })).toBeNull();
  });

  it("shows the interactive OpenQuestionsPanel for HumanClarificationNeeded with open questions", () => {
    renderPage({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [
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
          createdAt: "2024-01-01T00:00:00Z",
        },
      ],
      events: [],
    });
    expect(screen.getByTestId("open-questions-panel").textContent).toBe("1");
  });

  it("shows only optional questions in the secondary panel for AwaitingPlanApproval", () => {
    renderPage({
      run: makeRun({ state: "AwaitingPlanApproval" }),
      artifacts: [
        {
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
        },
      ],
      events: [],
    });
    // Only the one optional question should be passed through.
    expect(screen.getByTestId("open-questions-panel").textContent).toBe("1");
  });

  it("does not render an OpenQuestionsPanel when there is no Plan artifact", () => {
    renderPage({ run: makeRun({ state: "HumanClarificationNeeded" }), artifacts: [], events: [] });
    expect(screen.queryByTestId("open-questions-panel")).toBeNull();
  });

  it("clicking the ActionBar's scroll-to-questions action does not throw when there is no questions panel", async () => {
    renderPage({ run: makeRun(), artifacts: [], events: [] });
    await expect(userEvent.click(screen.getByText("scroll-to-questions"))).resolves.not.toThrow();
  });

  it("scrolls the questions panel into view when one is rendered", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    renderPage({
      run: makeRun({ state: "HumanClarificationNeeded" }),
      artifacts: [
        {
          id: "a1",
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: {
            openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
          },
          rawText: "",
          createdAt: "2024-01-01T00:00:00Z",
        },
      ],
      events: [],
    });

    await userEvent.click(screen.getByText("scroll-to-questions"));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });

    // @ts-expect-error -- cleanup the polyfill
    delete Element.prototype.scrollIntoView;
  });
});
