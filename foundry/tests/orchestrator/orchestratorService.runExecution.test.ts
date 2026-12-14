import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/worktree",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "Test plan",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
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

function makePlanArtifact(plan: Plan): Artifact {
  return {
    id: "artifact-plan",
    runId: "run-1",
    type: "Plan",
    version: plan.planVersion,
    payloadJson: plan,
    rawText: "{}",
    createdAt: new Date(),
  };
}

function buildDeps(run: Run, plan: Plan) {
  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn().mockResolvedValue(run),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    update: vi.fn().mockResolvedValue(makeRun({ ...run, prNumber: 42, executorRuntime: "claude-code" })),
    updateState: vi.fn().mockResolvedValue(makeRun({ ...run, state: RunState.AIReview })),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makePlanArtifact(plan));
      return Promise.resolve(null);
    }),
  };

  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Issue",
      description: "Desc",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
  };
  const githubClient = { getDefaultBranch: vi.fn().mockResolvedValue("main"), getPRDiff: vi.fn() };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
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
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const executorAgent = { run: vi.fn() };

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
      plannerAgent: { run: vi.fn() },
      planReviewerAgent: { run: vi.fn() },
      planReviserAgent: { run: vi.fn() },
      executorAgent,
      reviewerAgent: { run: vi.fn() },
      remediationAgent: { run: vi.fn() },
      logger,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    gitService,
    executorAgent,
    logger,
  };
}

describe("OrchestratorService.runExecution", () => {
  it("rejects when the run is not in the Implementing state", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("skips the git checkpoint commit when the run has no branchName yet", async () => {
    const run = makeRun({ branchName: null });
    const plan = makePlan();
    const { deps, gitService, executorAgent } = buildDeps(run, plan);
    executorAgent.run.mockResolvedValue({
      report: { summary: "done", filesChanged: ["src/a.ts"], notes: [], checks: { lint: { status: "pass", details: "" }, typecheck: { status: "pass", details: "" }, tests: { status: "pass", details: "" } } },
      prNumber: 42,
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(run);

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("pushes a WIP checkpoint commit before executing when the run already has a branch", async () => {
    const run = makeRun({ branchName: "ai/lin-1" });
    const plan = makePlan();
    const { deps, gitService, executorAgent } = buildDeps(run, plan);
    executorAgent.run.mockResolvedValue({
      report: { summary: "done", filesChanged: ["src/a.ts"], notes: [], checks: { lint: { status: "pass", details: "" }, typecheck: { status: "pass", details: "" }, tests: { status: "pass", details: "" } } },
      prNumber: 42,
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(run);

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/lin-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/lin-1",
      expect.stringContaining("checkpoint"),
    );
  });

  it("on success: persists the PR number, posts the report comment, and hands off to runReview", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, runRepo, linearClient, executorAgent } = buildDeps(run, plan);
    const report = { summary: "Implemented X", filesChanged: ["src/a.ts"], notes: [], checks: { lint: { status: "pass", details: "" }, typecheck: { status: "pass", details: "" }, tests: { status: "pass", details: "" } } };
    executorAgent.run.mockResolvedValue({ report, prNumber: 42 });
    const svc = new OrchestratorService(deps as never);
    const reviewedRun = makeRun({ state: RunState.AIReview });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(reviewedRun);

    const result = await svc.runExecution("run-1");

    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ prNumber: 42, executorRuntime: "claude-code" }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Implemented X"),
    );
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(reviewedRun);
  });

  it("on executor timeout: pauses the run with BLOCKED, posts a timeout comment, and returns without reviewing", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, linearClient, executorAgent } = buildDeps(run, plan);
    executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));
    const svc = new OrchestratorService(deps as never);
    const blockedRun = makeRun({ state: RunState.AIBlocked });
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...a: unknown[]) => Promise<Run> }, "transitionAndRecord")
      .mockResolvedValue(blockedRun);
    const runReviewSpy = vi.spyOn(svc, "runReview");

    const result = await svc.runExecution("run-1");

    expect(transitionSpy).toHaveBeenCalledWith(
      run,
      RunEvent.BLOCKED,
      "orchestrator",
      expect.objectContaining({ reason: expect.stringContaining("Executor timed out") }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Executor timed out"),
    );
    expect(runReviewSpy).not.toHaveBeenCalled();
    expect(result).toBe(blockedRun);
  });

  it("propagates a non-timeout error from the executor agent without transitioning the run", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps } = buildDeps(run, plan);
    const { executorAgent } = buildDeps(run, plan);
    executorAgent.run.mockRejectedValue(new Error("unexpected crash"));
    const svc = new OrchestratorService({ ...deps, executorAgent } as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow("unexpected crash");
  });

  it("recovers a stranded execution: skips the executor and goes straight to review when an ExecutionReport exists without a matching EXECUTION_FINISHED event", async () => {
    const run = makeRun({ prNumber: 7 });
    const plan = makePlan();
    const { deps, artifactRepo, eventRepo, executorAgent } = buildDeps(run, plan);

    const reportCreatedAt = new Date("2024-01-01T00:05:00Z");
    const startedAt = new Date("2024-01-01T00:00:00Z");
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makePlanArtifact(plan));
      if (type === "ExecutionReport") {
        return Promise.resolve({
          id: "artifact-report",
          runId: "run-1",
          type: "ExecutionReport",
          version: 1,
          payloadJson: {},
          rawText: "{}",
          createdAt: reportCreatedAt,
        });
      }
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: RunEvent.EXECUTION_STARTED, source: "orchestrator", payloadJson: {}, createdAt: startedAt },
    ]);

    const svc = new OrchestratorService(deps as never);
    const reviewedRun = makeRun({ state: RunState.AIReview });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(reviewedRun);
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...a: unknown[]) => Promise<Run> }, "transitionAndRecord")
      .mockResolvedValue(run);

    const result = await svc.runExecution("run-1");

    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(transitionSpy).toHaveBeenCalledWith(
      run,
      RunEvent.EXECUTION_FINISHED,
      "executor-agent",
      expect.objectContaining({ recovered: true }),
    );
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(reviewedRun);
  });
});
