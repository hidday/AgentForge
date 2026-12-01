import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.AwaitingPlanApproval,
    planVersion: 1,
    approvedPlanVersion: null,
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

function buildDeps(opts: { activeRun?: Run | null } = {}) {
  const activeRun = opts.activeRun === undefined ? makeRun() : opts.activeRun;

  const runRepo = {
    findById: vi.fn().mockResolvedValue(activeRun),
    findActiveByIssueId: vi.fn().mockResolvedValue(activeRun),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) =>
      Promise.resolve({ ...activeRun, state }),
    ),
    update: vi.fn().mockResolvedValue(activeRun),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-1" }),
    findByRunId: vi.fn().mockResolvedValue([]),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-1" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn(),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue({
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
    }),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/repo"),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue({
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
    }),
    getDefaultRepo: vi.fn(),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const dashboardEmitter = {
    emitStateChanged: vi.fn(),
    emitArtifactCreated: vi.fn(),
    emitRunCreated: vi.fn(),
    emitQuestionsAnswered: vi.fn(),
  };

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
      dashboardEmitter,
    },
    runRepo,
    logger,
  };
}

describe("OrchestratorService.handleLinearWebhook", () => {
  it("issue.created is a no-op", async () => {
    const { deps, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });
    expect(logger.info).toHaveBeenCalled();
  });

  it("issue.updated is a no-op", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    await expect(
      svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" }),
    ).resolves.toBeUndefined();
  });

  it("comment.command with a command dispatches to handleCommand", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    await svc.handleLinearWebhook({
      action: "comment.command",
      issueId: "LIN-1",
      command: { type: "pause-ai" },
    });
    expect(runRepo.findActiveByIssueId).toHaveBeenCalledWith("LIN-1");
  });

  it("comment.command without a command does not dispatch", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });
    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.handleCommand", () => {
  it("ai-plan starts a run", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { deps, runRepo } = buildDeps({ activeRun: run });
    runRepo.findActiveByIssueId.mockResolvedValueOnce(run); // startRun's own lookup
    const svc = new OrchestratorService(deps as never);
    const result = await svc.handleCommand("LIN-1", { type: "ai-plan" });
    expect(result).toBeUndefined();
    expect(runRepo.findActiveByIssueId).toHaveBeenCalled();
  });

  it("run-ai starts a run (alias of ai-plan)", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { deps, runRepo } = buildDeps({ activeRun: run });
    const svc = new OrchestratorService(deps as never);
    await svc.handleCommand("LIN-1", { type: "run-ai" });
    expect(runRepo.findActiveByIssueId).toHaveBeenCalled();
  });

  it("approve-plan with an active run approves and executes", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: null });
    const { deps, runRepo } = buildDeps({ activeRun: run });
    const svc = new OrchestratorService(deps as never);
    const approveSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(run);
    const executeSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(runRepo.findActiveByIssueId).toHaveBeenCalledWith("LIN-1");
    expect(approveSpy).toHaveBeenCalledWith(run.id);
    expect(executeSpy).toHaveBeenCalledWith(run.id);
  });

  it("approve-plan with no active run does nothing", async () => {
    const { deps } = buildDeps({ activeRun: null });
    const svc = new OrchestratorService(deps as never);
    const approveSpy = vi.spyOn(svc, "approvePlan");
    await svc.handleCommand("LIN-1", { type: "approve-plan" });
    expect(approveSpy).not.toHaveBeenCalled();
  });

  it("reject-plan with an active run rejects with the comment body", async () => {
    const run = makeRun();
    const { deps } = buildDeps({ activeRun: run });
    const svc = new OrchestratorService(deps as never);
    const rejectSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(run);
    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs more detail" });
    expect(rejectSpy).toHaveBeenCalledWith(run.id, "needs more detail", "linear");
  });

  it("reject-plan with no active run does nothing", async () => {
    const { deps } = buildDeps({ activeRun: null });
    const svc = new OrchestratorService(deps as never);
    const rejectSpy = vi.spyOn(svc, "rejectPlan");
    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "x" });
    expect(rejectSpy).not.toHaveBeenCalled();
  });

  it("re-review with an active run triggers runReview", async () => {
    const run = makeRun();
    const { deps } = buildDeps({ activeRun: run });
    const svc = new OrchestratorService(deps as never);
    const reviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(run);
    await svc.handleCommand("LIN-1", { type: "re-review" });
    expect(reviewSpy).toHaveBeenCalledWith(run.id);
  });

  it("re-review with no active run does nothing", async () => {
    const { deps } = buildDeps({ activeRun: null });
    const svc = new OrchestratorService(deps as never);
    const reviewSpy = vi.spyOn(svc, "runReview");
    await svc.handleCommand("LIN-1", { type: "re-review" });
    expect(reviewSpy).not.toHaveBeenCalled();
  });

  it("pause-ai with an active run transitions to AIBlocked", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { deps, runRepo } = buildDeps({ activeRun: run });
    const svc = new OrchestratorService(deps as never);
    await svc.handleCommand("LIN-1", { type: "pause-ai" });
    expect(runRepo.updateState).toHaveBeenCalledWith(run.id, RunState.AIBlocked);
  });

  it("pause-ai with no active run does nothing", async () => {
    const { deps, runRepo } = buildDeps({ activeRun: null });
    const svc = new OrchestratorService(deps as never);
    await svc.handleCommand("LIN-1", { type: "pause-ai" });
    expect(runRepo.updateState).not.toHaveBeenCalled();
  });

  it("resume-ai with an active run transitions AIBlocked back to Todo", async () => {
    const run = makeRun({ state: RunState.AIBlocked });
    const { deps, runRepo } = buildDeps({ activeRun: run });
    const svc = new OrchestratorService(deps as never);
    await svc.handleCommand("LIN-1", { type: "resume-ai" });
    expect(runRepo.updateState).toHaveBeenCalledWith(run.id, RunState.Todo);
  });

  it("resume-ai with no active run does nothing", async () => {
    const { deps, runRepo } = buildDeps({ activeRun: null });
    const svc = new OrchestratorService(deps as never);
    await svc.handleCommand("LIN-1", { type: "resume-ai" });
    expect(runRepo.updateState).not.toHaveBeenCalled();
  });

  it("unknown command logs a warning and performs no action", async () => {
    const { deps, logger, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    await svc.handleCommand("LIN-1", { type: "unknown" });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "LIN-1" }),
      "Unknown command received",
    );
    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without creating a new one", async () => {
    const existing = makeRun({ id: "existing-run", state: RunState.Implementing });
    const { deps, runRepo } = buildDeps({ activeRun: existing });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result).toEqual(existing);
    expect(runRepo.create).not.toHaveBeenCalled();
  });

  it("creates a new run, transitions through RUN_REQUESTED/PLAN_CREATED and runs plan review", async () => {
    const { deps, runRepo } = buildDeps({ activeRun: null });
    const createdRun = makeRun({ id: "new-run", state: RunState.Todo, planVersion: 1 });
    let currentState = RunState.Todo;
    runRepo.create.mockResolvedValue(createdRun);
    runRepo.update.mockImplementation((_id: string, data: Partial<Run>) =>
      Promise.resolve({ ...createdRun, state: currentState, ...data }),
    );
    runRepo.updateState.mockImplementation((_id: string, state: RunState) => {
      currentState = state;
      return Promise.resolve({ ...createdRun, state: currentState });
    });
    runRepo.findById.mockImplementation(() =>
      Promise.resolve({ ...createdRun, state: currentState }),
    );

    (deps.plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      planVersion: 1,
      summary: "s",
      requirementsTraceability: "",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [{ id: "s1", title: "t", description: "d" }],
      testPlan: "run tests",
      confidence: 0.9,
    });
    (deps.planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "approved",
      summary: "ok",
      findings: [],
    });
    (deps.artifactRepo.findLatestByType as ReturnType<typeof vi.fn>).mockImplementation(
      (_runId: string, type: string) => {
        if (type === "Plan") {
          return Promise.resolve({
            id: "a1",
            runId: "new-run",
            type: "Plan",
            version: 1,
            payloadJson: {
              planVersion: 1,
              summary: "s",
              requirementsTraceability: "",
              assumptions: [],
              openQuestions: [],
              risks: [],
              steps: [{ id: "s1", title: "t", description: "d" }],
              testPlan: "run tests",
              confidence: 0.9,
            },
            rawText: "{}",
            createdAt: new Date(),
          });
        }
        return Promise.resolve(null);
      },
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.startRun("LIN-1");

    expect(deps.repoRegistry.resolveForIssue).toHaveBeenCalled();
    expect(deps.gitService.setupRunWorktree).toHaveBeenCalled();
    expect(deps.dashboardEmitter.emitRunCreated).toHaveBeenCalledWith(
      "new-run",
      "LIN-1",
      "test-repo",
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("pauses for human clarification when the plan has blocking open questions", async () => {
    const { deps, runRepo } = buildDeps({ activeRun: null });
    const createdRun = makeRun({ id: "new-run-2", state: RunState.Todo, planVersion: 1 });
    let currentState = RunState.Todo;
    runRepo.create.mockResolvedValue(createdRun);
    runRepo.update.mockImplementation((_id: string, data: Partial<Run>) =>
      Promise.resolve({ ...createdRun, state: currentState, ...data }),
    );
    runRepo.updateState.mockImplementation((_id: string, state: RunState) => {
      currentState = state;
      return Promise.resolve({ ...createdRun, state: currentState });
    });
    runRepo.findById.mockImplementation(() =>
      Promise.resolve({ ...createdRun, state: currentState }),
    );

    (deps.plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      planVersion: 1,
      summary: "s",
      requirementsTraceability: "",
      assumptions: [],
      openQuestions: [{ id: "q1", question: "What env?", requiredForExecution: true }],
      risks: [],
      steps: [{ id: "s1", title: "t", description: "d" }],
      testPlan: "run tests",
      confidence: 0.5,
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.startRun("LIN-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(deps.planReviewerAgent.run).not.toHaveBeenCalled();
  });
});
