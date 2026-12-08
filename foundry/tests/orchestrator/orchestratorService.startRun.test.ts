import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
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
    branchName: null,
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
    repoRegistry,
    plannerAgent,
    planReviewerAgent,
    gitService,
    dashboardEmitter,
  };
}

describe("OrchestratorService getters", () => {
  it("expose the injected repositories and linear client", () => {
    const { deps, runRepo, artifactRepo, eventRepo, linearClient } = buildDeps({
      agentSkillRepo: { marker: "skill-repo" },
    });
    const svc = new OrchestratorService(deps as never);

    expect(svc.getRunRepo()).toBe(runRepo);
    expect(svc.getArtifactRepo()).toBe(artifactRepo);
    expect(svc.getEventRepo()).toBe(eventRepo);
    expect(svc.getLinearClient()).toBe(linearClient);
    expect(svc.getAgentSkillRepo()).toEqual({ marker: "skill-repo" });
  });

  it("getAgentSkillRepo returns undefined when not configured", () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });
});

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without creating a new one or re-planning", async () => {
    const { deps, runRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const activeRun = makeRun({ id: "existing-run", state: RunState.Planning });
    runRepo.findActiveByIssueId.mockResolvedValue(activeRun);

    const result = await svc.startRun("LIN-1");

    expect(result).toBe(activeRun);
    expect(runRepo.create).not.toHaveBeenCalled();
    expect(plannerAgent.run).not.toHaveBeenCalled();
  });

  it("happy path: creates the run, plans, and advances through plan review to AwaitingPlanApproval", async () => {
    const { deps, runRepo, artifactRepo, linearClient, repoRegistry, plannerAgent, planReviewerAgent, gitService } =
      buildDeps();
    const svc = new OrchestratorService(deps as never);

    const todoRun = makeRun({ id: "run-1", state: RunState.Todo });
    const planningRun = makeRun({ id: "run-1", state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ id: "run-1", state: RunState.PlanReview, planVersion: 1 });
    const awaitingApprovalRun = makeRun({
      id: "run-1",
      state: RunState.AwaitingPlanApproval,
      planVersion: 1,
    });

    const plan = makePlan({ openQuestions: [] });

    runRepo.findActiveByIssueId.mockResolvedValue(null);
    runRepo.create.mockResolvedValue(todoRun);
    runRepo.findById.mockResolvedValue(planReviewRun);
    runRepo.update
      .mockResolvedValueOnce({ ...todoRun, workingDirectory: "/tmp/worktree", branchName: "ai/run-test1234" })
      .mockResolvedValue({ ...planningRun });
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // RUN_REQUESTED -> Planning
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED -> PlanReview
      .mockResolvedValueOnce(awaitingApprovalRun); // PLAN_REVIEW_APPROVED -> AwaitingPlanApproval

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      return Promise.resolve(null);
    });

    plannerAgent.run.mockResolvedValue(plan);

    const result = await svc.startRun("LIN-1");

    expect(gitService.setupRunWorktree).toHaveBeenCalledWith(
      "/tmp/repo",
      "run-1",
      "main",
      "ai/lin-1-test-issue",
    );
    expect(repoRegistry.validateWorkingDirectory).toHaveBeenCalledWith("/tmp/repo");
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI planning started"),
    );
    expect(artifactRepo.create).toHaveBeenCalledWith(expect.objectContaining({ type: "TaskBundle" }));
    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      plan,
      expect.objectContaining({ repo: expect.objectContaining({ name: "test-repo" }) }),
      "run-1",
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });
});

describe("OrchestratorService.runPlanning", () => {
  it("re-plans with context from prior artifacts (previous plan, rejection, human/researched answers, plan review) and advances to plan review", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const planningRun = makeRun({ id: "run-1", state: RunState.Planning, planVersion: 1 });
    const planReviewRun = makeRun({ id: "run-1", state: RunState.PlanReview, planVersion: 2 });
    const awaitingApprovalRun = makeRun({
      id: "run-1",
      state: RunState.AwaitingPlanApproval,
      planVersion: 2,
    });

    const previousPlan = makePlan({ planVersion: 1 });
    const revisedPlan = makePlan({ planVersion: 2, openQuestions: [] });
    const rejectionPayload = { planVersion: 1, feedback: "Use OAuth2", source: "api", mode: "iterate" };
    const humanAnswers = { answers: [{ questionId: "q1", answer: "yes" }] };
    const researchedAnswers = { answers: [{ questionId: "q1", answer: "researched", confidence: "high" }] };
    const planReviewPayload = { summary: "needs tweaks", findings: [{ id: "f1", severity: "minor", title: "t", details: "d" }] };

    runRepo.findById.mockResolvedValueOnce(planningRun).mockResolvedValue(planReviewRun);
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });
    runRepo.updateState
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED -> PlanReview
      .mockResolvedValueOnce(awaitingApprovalRun); // PLAN_REVIEW_APPROVED -> AwaitingPlanApproval

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "RejectionContext") return Promise.resolve(makeArtifact({ type, payloadJson: rejectionPayload }));
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: previousPlan }));
      if (type === "HumanAnswers") return Promise.resolve(makeArtifact({ type, payloadJson: humanAnswers }));
      if (type === "ResearchedAnswers") return Promise.resolve(makeArtifact({ type, payloadJson: researchedAnswers }));
      if (type === "PlanReview") return Promise.resolve(makeArtifact({ type, payloadJson: planReviewPayload }));
      return Promise.resolve(null);
    });

    plannerAgent.run.mockResolvedValue(revisedPlan);
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    const result = await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 2,
        previousPlan,
        humanFeedback: { planVersion: 1, feedback: "Use OAuth2" },
        humanAnswers: humanAnswers.answers,
        researchedAnswers: researchedAnswers.answers,
        planReviewFindings: { summary: planReviewPayload.summary, findings: planReviewPayload.findings },
      }),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("pauses for human clarification when the re-plan has blocking open questions", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const planningRun = makeRun({ id: "run-1", state: RunState.Planning, planVersion: 1 });
    const clarificationRun = makeRun({ id: "run-1", state: RunState.HumanClarificationNeeded, planVersion: 2 });

    const blockedPlan = makePlan({
      planVersion: 2,
      openQuestions: [{ id: "q1", question: "Blocking?", requiredForExecution: true }],
    });

    runRepo.findById.mockResolvedValue(planningRun);
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // PLAN_CREATED (still reported as Planning run object reused for simplicity)
      .mockResolvedValueOnce(clarificationRun); // NEEDS_HUMAN_CLARIFICATION

    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(blockedPlan);

    const result = await svc.runPlanning("run-1");

    expect(planReviewerAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });

  it("throws when the run does not exist", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findById.mockResolvedValue(null);

    await expect(svc.runPlanning("missing")).rejects.toThrow("Run not found: missing");
  });
});

describe("OrchestratorService.retryRun", () => {
  it("re-establishes a worktree when the run has no branchName, then plans and reviews", async () => {
    const { deps, runRepo, artifactRepo, gitService, plannerAgent, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const runWithoutBranch = makeRun({ id: "run-1", state: RunState.Todo, branchName: null });
    const planningRun = makeRun({ id: "run-1", state: RunState.Planning });
    const planReviewRun = makeRun({ id: "run-1", state: RunState.PlanReview, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ id: "run-1", state: RunState.AwaitingPlanApproval, planVersion: 1 });

    runRepo.findById
      .mockResolvedValueOnce(runWithoutBranch)
      .mockResolvedValue(planReviewRun);
    runRepo.update
      .mockResolvedValueOnce({ ...runWithoutBranch, workingDirectory: "/tmp/worktree", branchName: "ai/retry" })
      .mockResolvedValue(planningRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun) // RUN_REQUESTED -> Planning
      .mockResolvedValueOnce(planReviewRun) // PLAN_CREATED -> PlanReview
      .mockResolvedValueOnce(awaitingApprovalRun); // PLAN_REVIEW_APPROVED -> AwaitingPlanApproval

    const plan = makePlan({ openQuestions: [] });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(plan);
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    const result = await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("does not re-setup the worktree when the run already has a branchName", async () => {
    const { deps, runRepo, artifactRepo, gitService, plannerAgent, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const runWithBranch = makeRun({ id: "run-1", state: RunState.Todo, branchName: "ai/existing" });
    const planningRun = makeRun({ id: "run-1", state: RunState.Planning });
    const planReviewRun = makeRun({ id: "run-1", state: RunState.PlanReview, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ id: "run-1", state: RunState.AwaitingPlanApproval, planVersion: 1 });

    runRepo.findById
      .mockResolvedValueOnce(runWithBranch)
      .mockResolvedValue(planReviewRun);
    runRepo.update.mockResolvedValue(planningRun);
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(awaitingApprovalRun);

    const plan = makePlan({ openQuestions: [] });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(plan);
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });
});
