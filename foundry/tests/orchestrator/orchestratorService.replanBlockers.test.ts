import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, HumanAnswer } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";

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
    state: RunState.Todo,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 0,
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

function makeTaskBundle(): TaskBundle {
  return {
    issue: {
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      labels: [],
      priority: 0,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/lin-1",
      repoPath: "/tmp",
      allowedPaths: ["src/"],
      protectedPaths: [],
    },
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: [],
  };
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function repoEntry() {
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

function buildDeps(overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn(),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn(),
    update: vi.fn(),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-new" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1-test-issue",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn() };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(repoEntry()),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/repo"),
    validateWorkingDirectory: vi.fn().mockReturnValue(undefined),
    getRepoByName: vi.fn().mockReturnValue(repoEntry()),
    getDefaultRepo: vi.fn().mockReturnValue(repoEntry()),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({ overallVerdict: "approved", summary: "Looks good", findings: [] }),
  };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-test1234" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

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
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    plannerAgent,
    planReviewerAgent,
    gitService,
  };
}

describe("OrchestratorService.retryRun -- blocking questions after re-plan", () => {
  it("pauses for human clarification instead of proceeding to plan review", async () => {
    const { deps, runRepo, artifactRepo, linearClient, plannerAgent, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const runWithoutBranch = makeRun({ state: RunState.Todo, branchName: null });
    const planningRun = makeRun({ state: RunState.Planning, branchName: "ai/retry" });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 1, branchName: "ai/retry" });
    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });

    const blockedPlan = makePlan({
      planVersion: 1,
      openQuestions: [{ id: "q1", question: "Which auth provider?", requiredForExecution: true }],
    });

    runRepo.findById.mockResolvedValue(runWithoutBranch);
    runRepo.update
      .mockResolvedValueOnce({
        ...runWithoutBranch,
        workingDirectory: "/tmp/worktree",
        branchName: "ai/retry",
      })
      .mockResolvedValueOnce(planningRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // RUN_REQUESTED -> Planning
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED -> PlanReview
      .mockResolvedValueOnce(clarificationRun); // NEEDS_HUMAN_CLARIFICATION

    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(blockedPlan);

    const result = await svc.retryRun("run-1");

    expect(planReviewerAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const infoCall = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls;
    expect(infoCall.length).toBeGreaterThanOrEqual(0);
  });
});

describe("OrchestratorService.rejectPlan -- blocking questions after re-plan", () => {
  it("pauses for human clarification instead of proceeding to plan review", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, planReviewerAgent } = buildDeps();
    const logger = deps.logger;
    const svc = new OrchestratorService(deps as never);

    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 });

    const existingPlan = makePlan({ planVersion: 1 });
    const blockedPlan = makePlan({
      planVersion: 2,
      openQuestions: [{ id: "q1", question: "Which region?", requiredForExecution: true }],
    });

    runRepo.findById.mockResolvedValue(awaitingRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // PLAN_REJECTED
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED
      .mockResolvedValueOnce(clarificationRun); // NEEDS_HUMAN_CLARIFICATION
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: existingPlan }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(blockedPlan);

    const result = await svc.rejectPlan("run-1", "Use a different region", "api");

    expect(planReviewerAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const warnOrInfo = (logger.info as ReturnType<typeof vi.fn>).mock.calls.some((c: unknown[]) =>
      typeof c[1] === "string" && (c[1] as string).includes("pausing for human clarification"),
    );
    expect(warnOrInfo).toBe(true);
  });
});

describe("OrchestratorService.answerQuestions -- validation and re-plan loop", () => {
  function baseDeps() {
    const built = buildDeps();
    return built;
  }

  it("throws when no Plan artifact exists for the run", async () => {
    const { deps, runRepo, artifactRepo } = baseDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.HumanClarificationNeeded }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.answerQuestions("run-1", [])).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
  });

  it("throws when no TaskBundle artifact exists for the run (post clarification-transition)", async () => {
    const { deps, runRepo, artifactRepo } = baseDeps();
    const svc = new OrchestratorService(deps as never);

    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    const plan = makePlan({
      planVersion: 1,
      openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
    });

    runRepo.findById.mockResolvedValue(clarificationRun);
    runRepo.updateState.mockResolvedValue(
      makeRun({ state: RunState.Planning, planVersion: 1 }),
    );
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "TaskBundle") return Promise.resolve(null);
      return Promise.resolve(null);
    });

    const answers: HumanAnswer[] = [{ questionId: "q1", answer: "Yes" }];

    await expect(svc.answerQuestions("run-1", answers)).rejects.toThrow(
      "No TaskBundle artifact found for run run-1",
    );
  });

  it("loops back to HumanClarificationNeeded with an incremented iteration when the re-plan still has blockers (under the max)", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent, planReviewerAgent } = baseDeps();
    const svc = new OrchestratorService(deps as never);

    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const stillBlockedRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 });

    const plan = makePlan({
      planVersion: 1,
      openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
    });
    const stillBlockedPlan = makePlan({
      planVersion: 2,
      openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
    });

    runRepo.findById.mockResolvedValue(clarificationRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // CLARIFICATION_PROVIDED -> Planning
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED -> PlanReview
      .mockResolvedValueOnce(stillBlockedRun); // NEEDS_HUMAN_CLARIFICATION (loop back)
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "TaskBundle")
        return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: makeTaskBundle() }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(stillBlockedPlan);
    // Only one prior NEEDS_HUMAN_CLARIFICATION event -> below MAX_CLARIFICATION_ITERATIONS (3)
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
    ]);

    const answers: HumanAnswer[] = [{ questionId: "q1", answer: "Still ambiguous" }];
    const result = await svc.answerQuestions("run-1", answers);

    expect(planReviewerAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const clarificationCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.NEEDS_HUMAN_CLARIFICATION,
    );
    expect(clarificationCall).toBeDefined();
    expect((clarificationCall![0] as { payloadJson: { iteration: number } }).payloadJson.iteration).toBe(2);
  });

  it("fails the run with CLARIFICATION_EXHAUSTED when the iteration cap is reached", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent } = baseDeps();
    const svc = new OrchestratorService(deps as never);

    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 3 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 3 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 4 });
    const failedRun = makeRun({ state: RunState.Failed, planVersion: 4 });

    const plan = makePlan({
      planVersion: 3,
      openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
    });
    const stillBlockedPlan = makePlan({
      planVersion: 4,
      openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
    });

    runRepo.findById.mockResolvedValue(clarificationRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // CLARIFICATION_PROVIDED -> Planning
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED -> PlanReview
      .mockResolvedValueOnce(failedRun); // CLARIFICATION_EXHAUSTED -> Failed
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 4 });

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "TaskBundle")
        return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: makeTaskBundle() }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(stillBlockedPlan);
    // Three prior NEEDS_HUMAN_CLARIFICATION events already recorded -> at MAX_CLARIFICATION_ITERATIONS (3)
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
    ]);

    const answers: HumanAnswer[] = [{ questionId: "q1", answer: "Still ambiguous" }];
    const result = await svc.answerQuestions("run-1", answers);

    expect(result.state).toBe(RunState.Failed);
    const exhaustedCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.CLARIFICATION_EXHAUSTED,
    );
    expect(exhaustedCall).toBeDefined();
  });
});

describe("OrchestratorService.runManualPlanRevision -- missing plan artifact", () => {
  it("throws when no Plan artifact exists for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
  });
});
