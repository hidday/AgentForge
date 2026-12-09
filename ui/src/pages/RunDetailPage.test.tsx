import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactNode } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { RunDetailPage } from "./RunDetailPage.tsx";
import { useRun } from "@/hooks/useRun.ts";
import { useActiveProcesses } from "@/hooks/useActiveProcesses.ts";
import { useRunSkills } from "@/hooks/useRunSkills.ts";

vi.mock("react-router-dom", () => ({
  useParams: () => ({ id: "run-1" }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

vi.mock("@/hooks/useRun.ts", () => ({ useRun: vi.fn() }));
vi.mock("@/hooks/useActiveProcesses.ts", () => ({ useActiveProcesses: vi.fn() }));
vi.mock("@/hooks/useRunSkills.ts", () => ({ useRunSkills: vi.fn() }));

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
  AgentOutputPanel: () => <div data-testid="agent-output" />,
}));
vi.mock("@/components/EventTimeline.tsx", () => ({
  EventTimeline: () => <div data-testid="event-timeline" />,
}));
vi.mock("@/components/ActionBar.tsx", () => ({
  ActionBar: ({
    onScrollToQuestions,
    hasOptionalQuestions,
  }: {
    onScrollToQuestions: () => void;
    hasOptionalQuestions: boolean;
  }) => (
    <div data-testid="action-bar" data-has-optional={String(hasOptionalQuestions)}>
      <button onClick={onScrollToQuestions}>Scroll</button>
    </div>
  ),
}));
vi.mock("@/components/OpenQuestionsPanel.tsx", () => ({
  OpenQuestionsPanel: ({ questions }: { questions: { id: string }[] }) => (
    <div data-testid="open-questions">{questions.map((q) => q.id).join(",")}</div>
  ),
}));
vi.mock("@/components/ChatPanel.tsx", () => ({
  ChatPanel: () => <div data-testid="chat-panel" />,
}));
vi.mock("@/components/DistilledSkillPanel.tsx", () => ({
  DistilledSkillPanel: () => <div data-testid="distilled-skill-panel" />,
}));

const mockUseRun = useRun as unknown as ReturnType<typeof vi.fn>;
const mockUseActiveProcesses = useActiveProcesses as unknown as ReturnType<typeof vi.fn>;
const mockUseRunSkills = useRunSkills as unknown as ReturnType<typeof vi.fn>;

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueTitle: "Fix the bug",
    linearIssueUrl: null,
    repo: "acme/repo",
    branchName: null,
    prNumber: null,
    state: "Implementing",
    workingDirectory: "/tmp/work",
    createdAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("RunDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseActiveProcesses.mockReturnValue({ processes: [], output: "" });
    mockUseRunSkills.mockReturnValue({ data: null, loading: false, error: null });
  });

  it("shows a loading indicator while the run is loading", () => {
    mockUseRun.mockReturnValue({ data: null, loading: true, error: null, refetch: vi.fn() });
    render(<RunDetailPage />);
    expect(screen.getByText(/loading run/i)).toBeDefined();
  });

  it("shows an error message when the run fails to load", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: "boom", refetch: vi.fn() });
    render(<RunDetailPage />);
    expect(screen.getByText("boom")).toBeDefined();
  });

  it("shows a fallback message when there is no error but also no data", () => {
    mockUseRun.mockReturnValue({ data: null, loading: false, error: null, refetch: vi.fn() });
    render(<RunDetailPage />);
    expect(screen.getByText("Run not found")).toBeDefined();
  });

  it("shows the open questions panel with all questions in HumanClarificationNeeded", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const planArtifact = {
      type: "Plan",
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "A?", requiredForExecution: true },
          { id: "q2", question: "B?", requiredForExecution: false },
        ],
      },
    };
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [planArtifact], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<RunDetailPage />);
    expect(screen.getByTestId("open-questions").textContent).toBe("q1,q2");
    expect(screen.getByTestId("action-bar").dataset.hasOptional).toBe("true");
  });

  it("shows only optional questions in AwaitingPlanApproval", () => {
    const run = makeRun({ state: "AwaitingPlanApproval" });
    const planArtifact = {
      type: "Plan",
      payloadJson: {
        openQuestions: [
          { id: "q1", question: "A?", requiredForExecution: true },
          { id: "q2", question: "B?", requiredForExecution: false },
        ],
      },
    };
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [planArtifact], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<RunDetailPage />);
    expect(screen.getByTestId("open-questions").textContent).toBe("q2");
  });

  it("does not render the open questions panel in other states even if questions exist", () => {
    const run = makeRun({ state: "Implementing" });
    const planArtifact = {
      type: "Plan",
      payloadJson: { openQuestions: [{ id: "q1", question: "A?", requiredForExecution: true }] },
    };
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [planArtifact], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<RunDetailPage />);
    expect(screen.queryByTestId("open-questions")).toBeNull();
    expect(screen.getByTestId("action-bar").dataset.hasOptional).toBe("false");
  });

  it("does not throw when scrolling to questions that are not rendered", () => {
    const run = makeRun({ state: "Implementing" });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<RunDetailPage />);
    expect(() => fireEvent.click(screen.getByText("Scroll"))).not.toThrow();
  });

  it("scrolls the questions panel into view when requested", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const planArtifact = {
      type: "Plan",
      payloadJson: { openQuestions: [{ id: "q1", question: "A?", requiredForExecution: true }] },
    };
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [planArtifact], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    render(<RunDetailPage />);
    fireEvent.click(screen.getByText("Scroll"));
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });

  it("falls back to the issue id when no title or identifier is present", () => {
    const run = makeRun({
      linearIssueTitle: null,
      linearIssueIdentifier: null,
      linearIssueId: "LIN-ABCDEFGH",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<RunDetailPage />);
    expect(screen.getByText("LIN-ABCD")).toBeDefined();
  });

  it("renders the Linear, PR, Cursor and Claude links when the run has the relevant fields", () => {
    const run = makeRun({
      linearIssueUrl: "https://linear.app/issue/LIN-1",
      branchName: "ai/run-1",
      prNumber: 42,
      workingDirectory: "/tmp/work",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<RunDetailPage />);

    expect(screen.getByTitle("Open in Linear").getAttribute("href")).toBe(
      "https://linear.app/issue/LIN-1",
    );
    expect(screen.getByTitle("Open PR on GitHub").getAttribute("href")).toBe(
      "https://github.com/acme/repo/pull/42",
    );
    expect(screen.getByTitle("Open in Cursor").getAttribute("href")).toBe("cursor://file/tmp/work");
    expect(
      screen.getByTitle("Open Claude Code session in this run's worktree"),
    ).toBeDefined();
    expect(
      screen.getByTitle("Open Claude Desktop (Code) in this run's worktree"),
    ).toBeDefined();
    expect(screen.getByText("ai/run-1")).toBeDefined();
  });

  it("omits the Linear, PR, Cursor and Claude links when the fields are absent", () => {
    const run = makeRun({
      linearIssueUrl: null,
      branchName: null,
      prNumber: null,
      workingDirectory: "",
    });
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<RunDetailPage />);

    expect(screen.queryByTitle("Open in Linear")).toBeNull();
    expect(screen.queryByTitle("Open PR on GitHub")).toBeNull();
    expect(screen.queryByTitle("Open in Cursor")).toBeNull();
  });
});
