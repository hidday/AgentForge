import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, ArtifactType, RunEventRecord } from "../../src/domain/types.js";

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
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wt",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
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

function makeFakeArtifactRepo() {
  const store = new Map<string, Artifact>();
  return {
    create: vi.fn(async (params: { type: ArtifactType; [k: string]: unknown }) => {
      const artifact = {
        id: "artifact-1",
        runId: "run-1",
        version: 1,
        payloadJson: {},
        rawText: "{}",
        createdAt: new Date(),
        ...params,
      } as Artifact;
      store.set(params.type, artifact);
      return artifact;
    }),
    findByRunId: vi.fn(async () => Array.from(store.values())),
    findLatestByType: vi.fn(async (_runId: string, type: string) => store.get(type) ?? null),
  };
}

function makeInjectionEvent(skillIds: string[], id = "evt-skill-injection"): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType: "SKILL_INJECTION",
    source: "orchestrator",
    payloadJson: { skillIds },
    createdAt: new Date(),
  };
}

function buildDeps(run: Run, events: RunEventRecord[], agentSkillRepoOverride?: Record<string, unknown>) {
  const runRepo = makeFakeRunRepo(run);
  const artifactRepo = makeFakeArtifactRepo();
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue(events) };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({ id: "LIN-1", title: "Test", description: "d", labels: [], priority: 0 }),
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
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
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
  const githubSync = { syncState: vi.fn().mockResolvedValue(undefined), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const agentSkillRepo = {
    findActiveByRepo: vi.fn().mockResolvedValue([]),
    countActiveByRepo: vi.fn().mockResolvedValue(0),
    create: vi.fn(),
    displaceAndCreate: vi.fn(),
    findById: vi.fn(),
    findLowestUtilityActive: vi.fn(),
    archiveById: vi.fn(),
    findTopKByRelevance: vi.fn().mockResolvedValue([]),
    incrementSuccess: vi.fn().mockImplementation((id: string) => Promise.resolve({ id, utilityScore: 0.5 })),
    incrementFailure: vi.fn().mockImplementation((id: string) => Promise.resolve({ id, utilityScore: 0.1 })),
    archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    ...agentSkillRepoOverride,
  };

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
    plannerAgent: { run: vi.fn() },
    planReviewerAgent: { run: vi.fn() },
    planReviserAgent: { run: vi.fn() },
    executorAgent: { run: vi.fn() },
    reviewerAgent: { run: vi.fn() },
    remediationAgent: { run: vi.fn() },
    agentSkillRepo,
    distillationAgent: { run: vi.fn().mockResolvedValue(undefined) },
    logger,
    dashboardEmitter: undefined,
  };

  return { deps, runRepo, eventRepo, agentSkillRepo, logger };
}

describe("OrchestratorService - updateSkillMetrics via transitionAndRecord", () => {
  beforeEach(() => vi.clearAllMocks());

  it("increments success and checks archival for every injected skill when a run reaches Done", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const events = [makeInjectionEvent(["skill-a", "skill-b"])];
    const { deps, agentSkillRepo } = buildDeps(run, events);
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-a");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-b");
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
  });

  it("deduplicates skill IDs injected across multiple SKILL_INJECTION events", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const events = [
      makeInjectionEvent(["skill-a"], "evt-1"),
      makeInjectionEvent(["skill-a", "skill-b"], "evt-2"),
    ];
    const { deps, agentSkillRepo } = buildDeps(run, events);
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-a");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-b");
  });

  it("does nothing when there are no SKILL_INJECTION events for the run", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps, agentSkillRepo } = buildDeps(run, []);
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).not.toHaveBeenCalled();
  });

  it("logs a warning and continues with remaining skills when updating one skill's metric throws", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const events = [makeInjectionEvent(["skill-bad", "skill-good"])];
    const { deps, agentSkillRepo, logger } = buildDeps(run, events, {
      incrementSuccess: vi.fn().mockImplementation((id: string) => {
        if (id === "skill-bad") return Promise.reject(new Error("db unavailable"));
        return Promise.resolve({ id, utilityScore: 0.5 });
      }),
    });
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-bad", error: "db unavailable" }),
      "Failed to update skill metric",
    );
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(1);
  });

  it("does nothing when agentSkillRepo is not configured on the service", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const events = [makeInjectionEvent(["skill-a"])];
    const { deps, agentSkillRepo } = buildDeps(run, events);
    const svc = new OrchestratorService({ ...deps, agentSkillRepo: undefined } as never);

    await expect(svc.approveHumanReview("run-1")).resolves.toBeDefined();
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("increments failure (not success) for injected skills when a run transitions to Failed", async () => {
    // Drive the run to Failed via answerQuestions' clarification-exhaustion path,
    // the other state (besides Done) that triggers updateSkillMetrics.
    const run = makeRun({
      state: RunState.HumanClarificationNeeded,
      planVersion: 2,
    });
    const priorClarifications: RunEventRecord[] = [
      { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      makeInjectionEvent(["skill-a"]),
    ];
    const { deps, agentSkillRepo } = buildDeps(run, priorClarifications);

    // Seed the Plan + TaskBundle artifacts answerQuestions needs.
    await deps.artifactRepo.create({
      runId: "run-1",
      type: "Plan",
      version: 2,
      payloadJson: {
        planVersion: 2,
        summary: "s",
        assumptions: [],
        openQuestions: [{ id: "q1", question: "Q?", requiredForExecution: true }],
        risks: [],
        steps: [{ id: "s1", title: "t", description: "d" }],
        testPlan: "tp",
        confidence: 0.9,
      },
      rawText: "{}",
    });
    await deps.artifactRepo.create({
      runId: "run-1",
      type: "TaskBundle",
      version: 1,
      payloadJson: {
        issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
        repo: { name: "test-repo", defaultBranch: "main", workingBranch: "ai/run-1", repoPath: "/tmp/wt", allowedPaths: ["src/"], protectedPaths: [] },
        constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
        definitionOfDone: [],
      },
      rawText: "{}",
    });
    deps.plannerAgent.run.mockResolvedValue({
      planVersion: 3,
      summary: "s",
      assumptions: [],
      openQuestions: [{ id: "q3", question: "Still unclear?", requiredForExecution: true }],
      risks: [],
      steps: [{ id: "s1", title: "t", description: "d" }],
      testPlan: "tp",
      confidence: 0.9,
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "a" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-a");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });
});
