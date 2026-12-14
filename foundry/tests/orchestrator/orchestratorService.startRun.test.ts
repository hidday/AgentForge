import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "Desc",
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/repo",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeRepoEntry() {
  return {
    name: "test-repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
  };
}

function makeIssue() {
  return {
    id: "LIN-1",
    identifier: "ENG-1",
    title: "Add feature",
    description: "Do the thing",
    branchName: "ai/lin-1-add-feature",
    state: "Todo",
    labels: [],
    priority: 1,
    url: "https://linear.app/x/LIN-1",
    project: "proj-1",
    team: "team-1",
  };
}

function makePlanWithBlockingQuestion(): Plan {
  return {
    planVersion: 1,
    summary: "Plan with a blocking question",
    assumptions: [],
    openQuestions: [
      { id: "q1", question: "Which auth provider?", requiredForExecution: true },
    ],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.5,
  };
}

function buildDeps() {
  const createdRun = makeRun({ state: RunState.Todo });
  const runAfterWorktreeUpdate = makeRun({
    state: RunState.Todo,
    workingDirectory: "/tmp/worktree",
    branchName: "ai/lin-1-add-feature",
  });
  const runAfterRunRequested = makeRun({ state: RunState.Planning });
  const runAfterPlanVersionUpdate = makeRun({ state: RunState.Planning, planVersion: 1 });
  const runAfterPlanCreated = makeRun({ state: RunState.PlanReview, planVersion: 1 });
  const runAfterClarification = makeRun({
    state: RunState.HumanClarificationNeeded,
    planVersion: 1,
  });

  const runRepo = {
    findActiveByIssueId: vi.fn().mockResolvedValue(null),
    findById: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn().mockResolvedValue(createdRun),
    findByIssueId: vi.fn(),
    update: vi
      .fn()
      .mockResolvedValueOnce(runAfterWorktreeUpdate) // after setupRunWorktree
      .mockResolvedValueOnce(runAfterPlanVersionUpdate), // after plannerAgent.run
    updateState: vi
      .fn()
      .mockResolvedValueOnce(runAfterRunRequested) // RUN_REQUESTED
      .mockResolvedValueOnce(runAfterPlanCreated) // PLAN_CREATED
      .mockResolvedValueOnce(runAfterClarification), // NEEDS_HUMAN_CLARIFICATION
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue(makeIssue()),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
  };

  const githubClient = {
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
    getPRDiff: vi.fn(),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(makeRepoEntry()),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/repo"),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(makeRepoEntry()),
    getDefaultRepo: vi.fn().mockReturnValue(makeRepoEntry()),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlanWithBlockingQuestion()) };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/lin-1-add-feature" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/repo"),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  return {
    deps: {
      runRepo,
      artifactRepo,
      eventRepo,
      linearClient,
      githubClient,
      gitService,
      repoRegistry,
      linearSync,
      githubSync,
      plannerAgent,
      planReviewerAgent,
      planReviserAgent,
      executorAgent,
      reviewerAgent,
      remediationAgent,
      logger,
    },
    runRepo,
    artifactRepo,
    linearClient,
    gitService,
    repoRegistry,
    plannerAgent,
  };
}

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without creating a new one when one is already active for the issue", async () => {
    const { deps, runRepo, gitService } = buildDeps();
    const activeRun = makeRun({ id: "run-existing", state: RunState.Implementing });
    runRepo.findActiveByIssueId.mockResolvedValue(activeRun);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result).toBe(activeRun);
    expect(runRepo.create).not.toHaveBeenCalled();
    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("creates a run, sets up a worktree, and pauses for human clarification when the plan has a blocking open question", async () => {
    const { deps, runRepo, linearClient, gitService, repoRegistry, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const result = await svc.startRun("LIN-1");

    expect(runRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ linearIssueId: "LIN-1", repo: "test-repo" }),
    );
    expect(gitService.setupRunWorktree).toHaveBeenCalledWith(
      "/tmp/repo",
      "run-1",
      "main",
      "ai/lin-1-add-feature",
    );
    expect(repoRegistry.validateWorkingDirectory).toHaveBeenCalledWith("/tmp/repo");
    expect(plannerAgent.run).toHaveBeenCalledTimes(1);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI planning started"),
    );
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });

  it("propagates an error from the Linear client when fetching the issue fails, before any run is created", async () => {
    const { deps, runRepo, linearClient } = buildDeps();
    linearClient.getIssue.mockRejectedValue(new Error("Linear API unavailable"));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.startRun("LIN-1")).rejects.toThrow("Linear API unavailable");
    expect(runRepo.create).not.toHaveBeenCalled();
  });
});
