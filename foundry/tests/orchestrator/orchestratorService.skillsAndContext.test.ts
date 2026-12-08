import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact } from "../../src/domain/types.js";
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

function repoEntry(overrides: Record<string, unknown> = {}) {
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
    ...overrides,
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
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn().mockRejectedValue(new Error("not mocked")) };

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
  const answerResearcherAgent = { run: vi.fn() };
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
      answerResearcherAgent,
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
    githubClient,
    plannerAgent,
    planReviewerAgent,
    answerResearcherAgent,
    logger,
  };
}

function setupStartRunHappyPath(deps: ReturnType<typeof buildDeps>["deps"], todoRun: Run) {
  (deps.linearClient.getIssue as ReturnType<typeof vi.fn>).mockResolvedValue({
    id: "LIN-1",
    title: "Test",
    description: "Test",
    branchName: "hidday/lin-1-test",
    labels: [],
    priority: 0,
  });
  (deps.repoRegistry.resolveForIssue as ReturnType<typeof vi.fn>).mockReturnValue(repoEntry());
  (deps.repoRegistry.resolveWorkingDirectory as ReturnType<typeof vi.fn>).mockReturnValue("/tmp");
  (deps.repoRegistry.validateWorkingDirectory as ReturnType<typeof vi.fn>).mockReturnValue(undefined);
  (deps.runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  (deps.runRepo.create as ReturnType<typeof vi.fn>).mockResolvedValue(todoRun);
}

describe("OrchestratorService.retrieveSkillsForPlanning (via startRun)", () => {
  it("records a SKILL_INJECTION event and passes priorSkills to the planner when relevant skills are found", async () => {
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([
        { id: "skill-1", repoSlug: "org/repo", name: "n", description: "d", taskCategory: "c", skillMarkdown: "md", utilityScore: 1, lastUsedAt: null },
      ]),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent, planReviewerAgent } = buildDeps({
      agentSkillRepo,
    });
    const svc = new OrchestratorService(deps as never);

    const todoRun = makeRun({ state: RunState.Todo, linearIssueTitle: "Fix the thing" });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const plan = makePlan({ openQuestions: [] });

    setupStartRunHappyPath(deps, todoRun);
    runRepo.findById.mockResolvedValue(planReviewRun);
    runRepo.update
      .mockResolvedValueOnce({
        ...todoRun,
        workingDirectory: "/tmp/worktree",
        branchName: "ai/run-test1234",
      })
      .mockResolvedValueOnce(planningRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(awaitingApprovalRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "TaskBundle")
        return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: makeTaskBundle() }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(plan);
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    await svc.startRun("LIN-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalled();
    const injectionCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(injectionCall).toBeDefined();
    expect((injectionCall![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds).toEqual([
      "skill-1",
    ]);
    expect(plannerAgent.run.mock.calls[0][2]).toMatchObject({
      priorSkills: expect.arrayContaining([expect.objectContaining({ id: "skill-1" })]),
    });
  });

  it("does not record a SKILL_INJECTION event when no relevant skills are found", async () => {
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([]),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent, planReviewerAgent } = buildDeps({
      agentSkillRepo,
    });
    const svc = new OrchestratorService(deps as never);

    const todoRun = makeRun({ state: RunState.Todo });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const plan = makePlan({ openQuestions: [] });

    setupStartRunHappyPath(deps, todoRun);
    runRepo.findById.mockResolvedValue(planReviewRun);
    runRepo.update
      .mockResolvedValueOnce({
        ...todoRun,
        workingDirectory: "/tmp/worktree",
        branchName: "ai/run-test1234",
      })
      .mockResolvedValueOnce(planningRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(awaitingApprovalRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(plan);
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    await svc.startRun("LIN-1");

    const injectionCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(injectionCall).toBeUndefined();
  });
});

describe("OrchestratorService.updateSkillMetrics (via approveHumanReview -> Done)", () => {
  it("calls incrementFailure (not incrementSuccess) when the run transitions to Failed", async () => {
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn(),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockResolvedValue({ id: "skill-1" }),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const { deps, runRepo, eventRepo } = buildDeps({ agentSkillRepo, answerResearcherAgent: undefined });
    const svc = new OrchestratorService(deps as never);

    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 3 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 3 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 4 });
    const failedRun = makeRun({ state: RunState.Failed, planVersion: 4, workingDirectory: "/tmp" });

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
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(failedRun);
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 4 });

    const { artifactRepo } = buildDeps();
    (deps.artifactRepo.findLatestByType as ReturnType<typeof vi.fn>).mockImplementation(
      (_runId: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        if (type === "TaskBundle")
          return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: makeTaskBundle() }));
        return Promise.resolve(null);
      },
    );
    void artifactRepo;
    (deps.plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(stillBlockedPlan);
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e4", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-1"] }, createdAt: new Date() },
    ]);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "Still ambiguous" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith({ id: "skill-1" });
  });
});

describe("OrchestratorService.buildTaskBundle (via rejectPlan)", () => {
  it("uses the GitHub default branch when it differs from the configured value, and logs a warning", async () => {
    const { deps, runRepo, artifactRepo, githubClient, plannerAgent, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    (githubClient.getDefaultBranch as ReturnType<typeof vi.fn>).mockResolvedValue("develop");

    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const plan = makePlan({ planVersion: 1 });

    runRepo.findById.mockResolvedValueOnce(run).mockResolvedValue(planReviewRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // PLAN_REJECTED
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED
      .mockResolvedValueOnce(awaitingApprovalRun); // PLAN_REVIEW_APPROVED (inside runPlanReview)
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));

    await svc.rejectPlan("run-1", "feedback", "api");

    expect(githubClient.getDefaultBranch).toHaveBeenCalledWith("test-repo");
    const bundlePassed = plannerAgent.run.mock.calls[0][0] as TaskBundle;
    expect(bundlePassed.repo.defaultBranch).toBe("develop");
    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) =>
        typeof c[1] === "string" && (c[1] as string).includes("differs from GitHub"),
    );
    expect(warnCall).toBeDefined();
  });

  it("keeps the configured default branch when GitHub agrees (no warning)", async () => {
    const { deps, runRepo, artifactRepo, githubClient, plannerAgent, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    (githubClient.getDefaultBranch as ReturnType<typeof vi.fn>).mockResolvedValue("main");

    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const plan = makePlan({ planVersion: 1 });

    runRepo.findById.mockResolvedValueOnce(run).mockResolvedValue(planReviewRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(awaitingApprovalRun);
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));

    await svc.rejectPlan("run-1", "feedback", "api");

    const bundlePassed = plannerAgent.run.mock.calls[0][0] as TaskBundle;
    expect(bundlePassed.repo.defaultBranch).toBe("main");
    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) =>
        typeof c[1] === "string" && (c[1] as string).includes("differs from GitHub"),
    );
    expect(warnCall).toBeUndefined();
  });
});

describe("OrchestratorService.loadReplanContext -- full prior context (via rejectPlan iterate mode)", () => {
  it("forwards prior human answers, researched answers, and plan review findings to the re-plan", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 2 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 3 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 3 });
    const previousPlan = makePlan({ planVersion: 2 });
    const humanAnswers = { answers: [{ questionId: "q1", answer: "yes" }] };
    const researchedAnswers = { answers: [{ questionId: "q1", answer: "researched", confidence: "high" }] };
    const planReviewPayload = {
      summary: "needs tweaks",
      findings: [{ id: "f1", severity: "minor", title: "t", details: "d" }],
    };

    runRepo.findById.mockResolvedValueOnce(run).mockResolvedValue(planReviewRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(awaitingApprovalRun);
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 3 });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: previousPlan }));
      if (type === "HumanAnswers") return Promise.resolve(makeArtifact({ type, payloadJson: humanAnswers }));
      if (type === "ResearchedAnswers")
        return Promise.resolve(makeArtifact({ type, payloadJson: researchedAnswers }));
      if (type === "PlanReview") return Promise.resolve(makeArtifact({ type, payloadJson: planReviewPayload }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3, openQuestions: [] }));

    await svc.rejectPlan("run-1", "more feedback", "api", "iterate");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        previousPlan,
        humanAnswers: humanAnswers.answers,
        researchedAnswers: researchedAnswers.answers,
        planReviewFindings: { summary: planReviewPayload.summary, findings: planReviewPayload.findings },
      }),
    );
  });
});

describe("OrchestratorService.maybeResearchAndReplan -- prior human answers present during research", () => {
  it("forwards existing human answers to the answer researcher agent", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, answerResearcherAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const todoRun = makeRun({ state: RunState.Todo });
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const planningRunV2 = makeRun({ state: RunState.Planning, planVersion: 2 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });

    const humanAnswers = { answers: [{ questionId: "q0", answer: "from a prior clarification round" }] };
    const initialPlanWithQuestions = makePlan({
      planVersion: 1,
      openQuestions: [{ id: "q1", question: "Optional thing?", requiredForExecution: false }],
    });
    const revisedPlanCleared = makePlan({ planVersion: 2, openQuestions: [] });

    setupStartRunHappyPath(deps, todoRun);
    runRepo.findById.mockResolvedValue(planReviewRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(awaitingApprovalRun);
    runRepo.update
      .mockResolvedValueOnce({ ...todoRun, workingDirectory: "/tmp/worktree", branchName: "ai/run-test1234" })
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planningRunV2);

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ResearchedAnswers") return Promise.resolve(null);
      if (type === "HumanAnswers") return Promise.resolve(makeArtifact({ type, payloadJson: humanAnswers }));
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: revisedPlanCleared }));
      if (type === "TaskBundle")
        return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: makeTaskBundle() }));
      return Promise.resolve(null);
    });

    plannerAgent.run.mockResolvedValueOnce(initialPlanWithQuestions).mockResolvedValueOnce(revisedPlanCleared);
    answerResearcherAgent.run.mockResolvedValue({
      summary: "Resolved.",
      answers: [{ questionId: "q1", question: "Optional thing?", answer: "Yes.", confidence: "high", sources: [] }],
      completedAt: "2026-05-17T12:00:00Z",
    });

    await svc.startRun("LIN-1");

    expect(answerResearcherAgent.run).toHaveBeenCalledWith(
      initialPlanWithQuestions,
      expect.anything(),
      "run-1",
      expect.objectContaining({ humanAnswers: humanAnswers.answers }),
    );
    // The post-research re-plan call must also carry the prior human answers forward.
    expect(plannerAgent.run.mock.calls[1][2]).toMatchObject({
      humanAnswers: humanAnswers.answers,
    });
  });
});
