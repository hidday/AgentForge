import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { PolicyError, ValidationError } from "../../src/utils/errors.js";
import type { Run, Artifact, ArtifactType, RunEventRecord, HumanAnswer } from "../../src/domain/types.js";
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
    state: RunState.HumanClarificationNeeded,
    planVersion: 2,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wt",
    latestArtifactVersion: 2,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 2,
    summary: "Test plan",
    assumptions: [],
    openQuestions: [
      { id: "q1", question: "What auth?", requiredForExecution: true },
      { id: "q2", question: "Perf target?", requiredForExecution: false },
    ],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
    ...overrides,
  };
}

function makeTaskBundle(): TaskBundle {
  return {
    issue: { id: "LIN-1", title: "Test issue", description: "desc", labels: [], priority: 0 },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/tmp/wt",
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
    version: 2,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function makeFakeRunRepo(initialRun: Run) {
  let current = { ...initialRun };
  return {
    findById: vi.fn(async (id: string) => (id === current.id ? { ...current } : null)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    update: vi.fn(async (_id: string, patch: Partial<Run>) => {
      current = { ...current, ...patch };
      return { ...current };
    }),
    updateState: vi.fn(async (_id: string, state: RunState) => {
      current = { ...current, state };
      return { ...current };
    }),
    getCurrent: () => current,
  };
}

function makeFakeArtifactRepo(initial: Partial<Record<ArtifactType, unknown>> = {}) {
  const store = new Map<string, Artifact>();
  for (const [type, payload] of Object.entries(initial)) {
    store.set(type, makeArtifact({ type: type as ArtifactType, payloadJson: payload }));
  }
  return {
    create: vi.fn(async (params: { type: ArtifactType; [k: string]: unknown }) => {
      const artifact = makeArtifact(params as Partial<Artifact>);
      store.set(params.type, artifact);
      return artifact;
    }),
    findByRunId: vi.fn(async () => Array.from(store.values())),
    findLatestByType: vi.fn(async (_runId: string, type: string) => store.get(type) ?? null),
  };
}

function makeFakeEventRepo(initialEvents: RunEventRecord[] = []) {
  const events = [...initialEvents];
  return {
    create: vi.fn(async (params: Record<string, unknown>) => {
      const evt: RunEventRecord = {
        id: `evt-${events.length}`,
        runId: params.runId as string,
        eventType: params.eventType as string,
        source: params.source as string,
        payloadJson: params.payloadJson ?? {},
        createdAt: new Date(),
      };
      events.push(evt);
      return evt;
    }),
    findByRunId: vi.fn(async () => [...events]),
  };
}

function buildDeps(
  run: Run,
  plan: Plan,
  opts: { initialEvents?: RunEventRecord[]; taskBundleArtifact?: boolean } = {},
) {
  const runRepo = makeFakeRunRepo(run);
  const artifacts: Partial<Record<ArtifactType, unknown>> = { Plan: plan };
  if (opts.taskBundleArtifact !== false) artifacts.TaskBundle = makeTaskBundle();
  const artifactRepo = makeFakeArtifactRepo(artifacts);
  const eventRepo = makeFakeEventRepo(opts.initialEvents ?? []);

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "desc",
      branchName: "ai/run-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn().mockResolvedValue("main") };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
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
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const dashboardEmitter = { emitQuestionsAnswered: vi.fn(), emitStateChanged: vi.fn(), emitRunCreated: vi.fn(), emitArtifactCreated: vi.fn() };
  const plannerAgent = { run: vi.fn() };

  const deps = {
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
    planReviewerAgent: { run: vi.fn() },
    planReviserAgent: { run: vi.fn() },
    executorAgent: { run: vi.fn() },
    reviewerAgent: { run: vi.fn() },
    remediationAgent: { run: vi.fn() },
    logger,
    dashboardEmitter,
  };

  return { deps, runRepo, artifactRepo, eventRepo, plannerAgent, dashboardEmitter, logger };
}

const ANSWERS: HumanAnswer[] = [{ questionId: "q1", answer: "OAuth2" }];

describe("OrchestratorService.answerQuestions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws a PolicyError when the run is not in a state that accepts answers", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { deps } = buildDeps(run, makePlan());
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", ANSWERS)).rejects.toThrow(PolicyError);
  });

  it("throws a ValidationError when an answer references an unknown questionId", async () => {
    const run = makeRun();
    const { deps } = buildDeps(run, makePlan());
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "bogus", answer: "x" }]),
    ).rejects.toThrow(ValidationError);
  });

  it("persists the answers artifact and emits emitQuestionsAnswered", async () => {
    const run = makeRun();
    const { deps, artifactRepo, dashboardEmitter } = buildDeps(run, makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(run);
    deps.plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3, openQuestions: [] }));

    await svc.answerQuestions("run-1", ANSWERS);

    const humanAnswersCall = artifactRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { type: string }).type === "HumanAnswers",
    );
    expect(humanAnswersCall).toBeDefined();
    expect((humanAnswersCall![0] as { payloadJson: { answers: HumanAnswer[] } }).payloadJson.answers).toEqual(
      ANSWERS,
    );
    expect(dashboardEmitter.emitQuestionsAnswered).toHaveBeenCalledWith("run-1", 1);
  });

  it("records answers without re-planning when state is AwaitingPlanApproval", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const { deps, plannerAgent, logger } = buildDeps(run, makePlan());
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", ANSWERS);

    expect(plannerAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", answerCount: 1 }),
      "Answers recorded for AwaitingPlanApproval run (no re-planning)",
    );
  });

  it("throws a ValidationError when required questions remain unanswered (HumanClarificationNeeded)", async () => {
    const run = makeRun();
    const { deps } = buildDeps(run, makePlan());
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q2", answer: "100ms" }]),
    ).rejects.toThrow(ValidationError);
  });

  it("re-plans with the human answers and proceeds to plan review when no blocking questions remain", async () => {
    const run = makeRun();
    const { deps, plannerAgent, runRepo } = buildDeps(run, makePlan());
    const revisedPlan = makePlan({ planVersion: 3, openQuestions: [] });
    plannerAgent.run.mockResolvedValue(revisedPlan);
    const svc = new OrchestratorService(deps as never);
    const planReviewSpy = vi
      .spyOn(svc, "runPlanReview")
      .mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    const result = await svc.answerQuestions("run-1", ANSWERS);

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ issue: expect.anything() }),
      "run-1",
      expect.objectContaining({ humanAnswers: ANSWERS, planVersionOverride: 3 }),
    );
    expect(runRepo.getCurrent().planVersion).toBe(3);
    expect(planReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.PlanReview);
  });

  it("re-enters HumanClarificationNeeded with the new blocking questions when some remain and the iteration cap isn't hit", async () => {
    const run = makeRun();
    const { deps, plannerAgent, runRepo } = buildDeps(run, makePlan());
    const revisedPlan = makePlan({
      planVersion: 3,
      openQuestions: [{ id: "q3", question: "Still unclear?", requiredForExecution: true }],
    });
    plannerAgent.run.mockResolvedValue(revisedPlan);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", ANSWERS);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(runRepo.getCurrent().state).toBe(RunState.HumanClarificationNeeded);
  });

  it("fails the run with CLARIFICATION_EXHAUSTED once the max clarification iterations are reached", async () => {
    const run = makeRun();
    const priorClarifications: RunEventRecord[] = [
      { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
    ];
    const { deps, plannerAgent, runRepo, logger } = buildDeps(run, makePlan(), {
      initialEvents: priorClarifications,
    });
    const revisedPlan = makePlan({
      planVersion: 3,
      openQuestions: [{ id: "q3", question: "Still unclear?", requiredForExecution: true }],
    });
    plannerAgent.run.mockResolvedValue(revisedPlan);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", ANSWERS);

    expect(result.state).toBe(RunState.Failed);
    expect(runRepo.getCurrent().state).toBe(RunState.Failed);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", clarificationCount: 3 }),
      "Clarification exhausted — run failed",
    );
  });

  it("throws when no TaskBundle artifact exists for the run", async () => {
    const run = makeRun();
    const { deps, plannerAgent } = buildDeps(run, makePlan(), { taskBundleArtifact: false });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", ANSWERS)).rejects.toThrow(
      "No TaskBundle artifact found for run run-1",
    );
  });
});
