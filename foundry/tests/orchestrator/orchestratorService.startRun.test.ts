import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: "https://linear.app/x",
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
    workingDirectory: "/tmp/work",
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
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
    ...overrides,
  };
}

function buildDeps(overrides: Record<string, unknown> = {}) {
  const createdRun = makeRun({ state: RunState.Todo, planVersion: 0 });
  // A minimal mutable store so update()/updateState() compose onto the
  // run's current fields instead of resetting it to a fixed snapshot --
  // mirrors how the real Prisma-backed repository behaves.
  const store = new Map<string, Run>([[createdRun.id, createdRun]]);

  const runRepo = {
    findById: vi.fn().mockImplementation((id: string) => Promise.resolve(store.get(id) ?? null)),
    findActiveByIssueId: vi.fn().mockResolvedValue(null),
    findAll: vi.fn(),
    create: vi.fn().mockImplementation(() => Promise.resolve(store.get(createdRun.id))),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((id: string, state: RunState) => {
      const current = store.get(id) as Run;
      const updated = { ...current, state };
      store.set(id, updated);
      return Promise.resolve(updated);
    }),
    update: vi.fn().mockImplementation((id: string, fields: Partial<Run>) => {
      const current = store.get(id) as Run;
      const updated = { ...current, ...fields };
      store.set(id, updated);
      return Promise.resolve(updated);
    }),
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

  const issue = {
    id: "LIN-1",
    identifier: "ENG-1",
    title: "Test issue",
    description: "Test description",
    branchName: "ai/lin-1",
    state: "Todo",
    labels: [],
    priority: 0,
    project: "test-project",
    team: "eng",
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue(issue),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = {
    getPRDiff: vi.fn(),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

  const repoEntry = {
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

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(repoEntry),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/work"),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(repoEntry),
    getDefaultRepo: vi.fn().mockReturnValue(repoEntry),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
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

  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlan({ planVersion: 1 })) };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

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
    gitService,
    plannerAgent,
    logger,
    dashboardEmitter,
    issue,
  };
}

describe("OrchestratorService.startRun", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the existing active run without creating a new one or contacting Linear", async () => {
    const { deps, runRepo, linearClient } = buildDeps();
    const existing = makeRun({ id: "existing-run", state: RunState.Planning });
    runRepo.findActiveByIssueId.mockResolvedValue(existing);

    const svc = new OrchestratorService(deps as never);
    const result = await svc.startRun("LIN-1");

    expect(result).toBe(existing);
    expect(linearClient.getIssue).not.toHaveBeenCalled();
    expect(runRepo.create).not.toHaveBeenCalled();
  });

  it("creates a run, sets up a worktree, and proceeds to plan review when there are no blocking questions", async () => {
    const { deps, runRepo, repoRegistry, gitService, dashboardEmitter, plannerAgent } =
      buildDeps();
    const svc = new OrchestratorService(deps as never);
    const finalRun = makeRun({ id: "run-1", state: RunState.AwaitingPlanApproval });
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(finalRun);

    const result = await svc.startRun("LIN-1");

    expect(repoRegistry.resolveForIssue).toHaveBeenCalledWith("test-project", "eng");
    expect(runRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ linearIssueId: "LIN-1", repo: "test-repo" }),
    );
    expect(gitService.setupRunWorktree).toHaveBeenCalled();
    expect(dashboardEmitter.emitRunCreated).toHaveBeenCalledWith("run-1", "LIN-1", "test-repo");
    expect(plannerAgent.run).toHaveBeenCalledOnce();
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(finalRun);
  });

  it("pauses for human clarification and never calls runPlanReview when the plan has blocking questions", async () => {
    const { deps, plannerAgent } = buildDeps();
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 1,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.startRun("LIN-1");

    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });

  it("rejects when the policy engine refuses to allow planning on the freshly created run", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Done }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.startRun("LIN-1")).rejects.toThrow(/Cannot plan when run is in state/);
  });

  it("persists a TaskBundle artifact exactly once via ensureTaskBundleArtifact", async () => {
    const { deps, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    await svc.startRun("LIN-1");

    const taskBundleCreateCalls = (
      artifactRepo.create as ReturnType<typeof vi.fn>
    ).mock.calls.filter((call: unknown[]) => (call[0] as { type: string }).type === "TaskBundle");
    expect(taskBundleCreateCalls).toHaveLength(1);
  });

  it("does not persist a second TaskBundle artifact if one already exists", async () => {
    const { deps, artifactRepo } = buildDeps();
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "TaskBundle" ? Promise.resolve({ id: "tb-1" }) : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    await svc.startRun("LIN-1");

    const taskBundleCreateCalls = (
      artifactRepo.create as ReturnType<typeof vi.fn>
    ).mock.calls.filter((call: unknown[]) => (call[0] as { type: string }).type === "TaskBundle");
    expect(taskBundleCreateCalls).toHaveLength(0);
  });
});

describe("OrchestratorService answer-researcher integration (via startRun)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("skips research entirely when the plan has no open questions", async () => {
    const answerResearcherAgent = { run: vi.fn() };
    const { deps, plannerAgent } = buildDeps({ answerResearcherAgent });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    await svc.startRun("LIN-1");

    expect(answerResearcherAgent.run).not.toHaveBeenCalled();
    expect(plannerAgent.run).toHaveBeenCalledOnce();
  });

  it("skips research when no answerResearcherAgent is configured, even with open questions", async () => {
    const { deps, plannerAgent } = buildDeps();
    plannerAgent.run.mockResolvedValue(
      makePlan({ openQuestions: [{ id: "q1", question: "?", requiredForExecution: false }] }),
    );
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    const result = await svc.startRun("LIN-1");

    expect(plannerAgent.run).toHaveBeenCalledOnce();
    expect(result).toBeDefined();
  });

  it("skips research when a ResearchedAnswers artifact already exists for the run", async () => {
    const answerResearcherAgent = { run: vi.fn() };
    const { deps, plannerAgent, artifactRepo, logger } = buildDeps({ answerResearcherAgent });
    plannerAgent.run.mockResolvedValue(
      makePlan({ openQuestions: [{ id: "q1", question: "?", requiredForExecution: false }] }),
    );
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "ResearchedAnswers" ? Promise.resolve({ id: "ra-1" }) : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    await svc.startRun("LIN-1");

    expect(answerResearcherAgent.run).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Answer researcher skipped (ResearchedAnswers artifact already exists for run)",
    );
  });

  it("invokes the researcher and re-plans when the plan has non-blocking open questions", async () => {
    const researched = {
      answers: [{ questionId: "q1", answer: "Use staging", confidence: "high" as const }],
    };
    const answerResearcherAgent = { run: vi.fn().mockResolvedValue(researched) };
    const { deps, plannerAgent, eventRepo, runRepo } = buildDeps({ answerResearcherAgent });

    const firstPlan = makePlan({
      planVersion: 1,
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: false }],
    });
    const revisedPlan = makePlan({ planVersion: 2, openQuestions: [] });
    plannerAgent.run.mockResolvedValueOnce(firstPlan).mockResolvedValueOnce(revisedPlan);

    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    await svc.startRun("LIN-1");

    expect(answerResearcherAgent.run).toHaveBeenCalledOnce();
    expect(plannerAgent.run).toHaveBeenCalledTimes(2);
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "RESEARCH_COMPLETED" }),
    );
    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ planVersion: 2 }),
    );
    expect(runPlanReviewSpy).toHaveBeenCalled();
  });
});
