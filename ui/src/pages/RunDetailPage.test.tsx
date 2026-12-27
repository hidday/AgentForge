import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { RunDetailPage } from "./RunDetailPage.tsx";
import { useRun } from "@/hooks/useRun.ts";
import { useRunSkills } from "@/hooks/useRunSkills.ts";
import { useActiveProcesses } from "@/hooks/useActiveProcesses.ts";
import type { Run, Artifact, RunEventRecord } from "@/api/client.ts";

vi.mock("@/hooks/useRun.ts", () => ({
  useRun: vi.fn(),
}));

vi.mock("@/hooks/useRunSkills.ts", () => ({
  useRunSkills: vi.fn(),
}));

vi.mock("@/hooks/useActiveProcesses.ts", () => ({
  useActiveProcesses: vi.fn(),
}));

const mockUseRun = useRun as unknown as ReturnType<typeof vi.fn>;
const mockUseRunSkills = useRunSkills as unknown as ReturnType<typeof vi.fn>;
const mockUseActiveProcesses = useActiveProcesses as unknown as ReturnType<typeof vi.fn>;

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-abcdefgh-1234",
    linearIssueId: "issue-abcdefgh",
    linearIssueIdentifier: "ENG-100",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the login bug",
    linearIssueUrl: null,
    repo: "acme/webapp",
    branchName: null,
    prNumber: null,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 1,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

const defaultSkillsData = {
  data: null,
  loading: false,
  error: null,
  refetch: vi.fn(),
};

function setHooks({
  run,
  artifacts = [],
  events = [],
  loading = false,
  error = null,
}: {
  run?: Run | null;
  artifacts?: Artifact[];
  events?: RunEventRecord[];
  loading?: boolean;
  error?: string | null;
}) {
  mockUseRun.mockReturnValue({
    data: run ? { run, artifacts, events } : null,
    loading,
    error,
    refetch: vi.fn(),
  });
  mockUseRunSkills.mockReturnValue(defaultSkillsData);
  mockUseActiveProcesses.mockReturnValue({
    processes: [],
    hasActive: false,
    output: "",
    activeProcessId: null,
  });
}

function renderPage(runId = "run-abcdefgh-1234") {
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
  });

  it("shows a loading indicator while the run is being fetched", () => {
    setHooks({ run: null, loading: true });

    renderPage();

    expect(screen.getByText(/loading run/i)).toBeDefined();
  });

  it("shows an error message when the hook reports an error", () => {
    setHooks({ run: null, loading: false, error: "Run fetch failed" });

    renderPage();

    expect(screen.getByText("Run fetch failed")).toBeDefined();
  });

  it("shows a not-found message when there is no error but also no data", () => {
    setHooks({ run: null, loading: false, error: null });

    renderPage();

    expect(screen.getByText(/run not found/i)).toBeDefined();
  });

  it("renders run metadata once loaded", () => {
    const run = makeRun({
      id: "run-abcdefgh-1234",
      linearIssueTitle: "Fix the login bug",
      repo: "acme/webapp",
      state: "Implementing",
    });
    setHooks({ run, artifacts: [], events: [] });

    renderPage();

    const header = screen.getByRole("banner");
    expect(within(header).getByText("Fix the login bug")).toBeDefined();
    expect(within(header).getByText("acme/webapp")).toBeDefined();
    expect(within(header).getByText("run-abcd")).toBeDefined();
    expect(within(header).getByText("Implementing")).toBeDefined();
  });

  it("falls back to the Linear issue identifier when there is no title", () => {
    const run = makeRun({
      linearIssueTitle: null,
      linearIssueIdentifier: "ENG-100",
    });
    setHooks({ run });

    renderPage();

    const header = screen.getByRole("banner");
    expect(within(header).getByText("ENG-100")).toBeDefined();
  });

  it("falls back to a truncated linearIssueId when there is no title or identifier", () => {
    const run = makeRun({
      linearIssueTitle: null,
      linearIssueIdentifier: null,
      linearIssueId: "issue-abcdefgh-9999",
    });
    setHooks({ run });

    renderPage();

    const header = screen.getByRole("banner");
    expect(within(header).getByText("issue-ab")).toBeDefined();
  });

  it("renders the Linear issue link when the run has a linearIssueUrl", () => {
    const run = makeRun({ linearIssueUrl: "https://linear.app/acme/issue/ENG-100" });
    setHooks({ run });

    renderPage();

    const link = screen.getByRole("link", { name: /linear/i });
    expect(link.getAttribute("href")).toBe("https://linear.app/acme/issue/ENG-100");
  });

  it("renders the PR link when the run has a prNumber", () => {
    const run = makeRun({ repo: "acme/webapp", prNumber: 42 });
    setHooks({ run });

    renderPage();

    const link = screen.getByRole("link", { name: /pr #42/i });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/webapp/pull/42");
  });

  it("renders the branch name and editor links when branchName and workingDirectory are set", () => {
    const run = makeRun({
      branchName: "feature/login-fix",
      workingDirectory: "/home/user/webapp",
    });
    setHooks({ run });

    renderPage();

    expect(screen.getByText("feature/login-fix")).toBeDefined();
    expect(screen.getByRole("link", { name: /cursor/i })).toBeDefined();
    expect(screen.getByRole("link", { name: /claude code/i })).toBeDefined();
  });

  it("shows the required open questions panel prominently when state is HumanClarificationNeeded", () => {
    const run = makeRun({ state: "HumanClarificationNeeded" });
    const artifacts: Artifact[] = [
      {
        id: "artifact-1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "What deployment target?", requiredForExecution: true },
            { id: "q2", question: "Any perf constraints?", requiredForExecution: false },
          ],
        },
        rawText: "",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    setHooks({ run, artifacts });

    renderPage();

    const panel = screen.getByRole("region", { name: /open questions/i });
    expect(within(panel).getByText("What deployment target?")).toBeDefined();
    expect(within(panel).getByText("Any perf constraints?")).toBeDefined();
  });

  it("shows only optional open questions when state is AwaitingPlanApproval", () => {
    const run = makeRun({ state: "AwaitingPlanApproval" });
    const artifacts: Artifact[] = [
      {
        id: "artifact-1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "Required question text", requiredForExecution: true },
            { id: "q2", question: "Optional question text", requiredForExecution: false },
          ],
        },
        rawText: "",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    setHooks({ run, artifacts });

    renderPage();

    const panel = screen.getByRole("region", { name: /open questions/i });
    expect(within(panel).getByText("Optional question text")).toBeDefined();
    expect(within(panel).queryByText("Required question text")).toBeNull();
  });

  it("does not render an open questions panel for states without open questions", () => {
    const run = makeRun({ state: "Implementing" });
    const artifacts: Artifact[] = [
      {
        id: "artifact-1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "Should not show", requiredForExecution: true },
          ],
        },
        rawText: "",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    setHooks({ run, artifacts });

    renderPage();

    expect(screen.queryByRole("region", { name: /open questions/i })).toBeNull();
  });

  it("passes distilled skill loading/error state through to the DistilledSkillPanel", () => {
    const run = makeRun();
    mockUseRun.mockReturnValue({
      data: { run, artifacts: [], events: [] },
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseRunSkills.mockReturnValue({
      data: null,
      loading: false,
      error: "Failed to fetch run skills",
    });
    mockUseActiveProcesses.mockReturnValue({
      processes: [],
      hasActive: false,
      output: "",
      activeProcessId: null,
    });

    renderPage();

    expect(screen.getByText(/failed to fetch run skills/i)).toBeDefined();
  });

  it("scrolls the open questions panel into view when the action bar button is clicked", async () => {
    const user = userEvent.setup();
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    const run = makeRun({ state: "HumanClarificationNeeded" });
    const artifacts: Artifact[] = [
      {
        id: "artifact-1",
        runId: run.id,
        type: "Plan",
        version: 1,
        payloadJson: {
          openQuestions: [
            { id: "q1", question: "Which env?", requiredForExecution: true },
          ],
        },
        rawText: "",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    setHooks({ run, artifacts });

    renderPage();

    await user.click(screen.getByRole("button", { name: /answer questions/i }));

    expect(scrollIntoViewMock).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
  });
});
