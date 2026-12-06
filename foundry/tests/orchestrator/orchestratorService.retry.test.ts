import { describe, it, expect, vi, afterEach } from "vitest";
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
    branchName: null,
    prNumber: null,
    state: RunState.Planning,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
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

function makeTaskBundle(): TaskBundle {
  return {
    issue: { id: "LIN-1", title: "Test", description: "Test", labels: [], priority: 0 },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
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

function asArtifact(type: string, version: number, payloadJson: unknown): Artifact {
  return {
    id: `artifact-${type}-${version}`,
    runId: "run-1",
    type: type as Artifact["type"],
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt: new Date(),
  };
}

function buildDeps() {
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
      title: "Test",
      description: "Test",
      branchName: "ai/run-1",
      labels: [],
      priority: 0,
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn(),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(null),
    getDefaultRepo: vi.fn().mockReturnValue({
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
    setupRunWorktree: vi.fn().mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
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
    artifactRepo,
    plannerAgent,
    repoRegistry,
    gitService,
  };
}

const SENTINEL_PLAN_REVIEW_RESULT = makeRun({ state: RunState.AwaitingPlanApproval });

describe("OrchestratorService.runPlanning", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("re-plans with no prior context, persists planVersion, and hands off to runPlanReview when there are no blockers", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(SENTINEL_PLAN_REVIEW_RESULT);

    const run = makeRun({ state: RunState.Planning, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockResolvedValue(null); // no rejection/previous/human/researched/review context
    const newPlan = makePlan({ planVersion: 2, openQuestions: [] });
    plannerAgent.run.mockResolvedValue(newPlan);
    runRepo.update.mockResolvedValue(makeRun({ planVersion: 2 }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    const result = await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(expect.anything(), "run-1", { planVersionOverride: 2 });
    expect(runRepo.update).toHaveBeenCalledWith("run-1", {
      planVersion: 2,
      plannerRuntime: "claude-code",
    });
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(SENTINEL_PLAN_REVIEW_RESULT);
  });

  it("forwards rejection feedback, previous plan, human answers, researched answers, and plan review findings when they exist", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(SENTINEL_PLAN_REVIEW_RESULT);

    const run = makeRun({ state: RunState.Planning, planVersion: 2 });
    runRepo.findById.mockResolvedValue(run);

    const previousPlan = makePlan({ planVersion: 2 });
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "RejectionContext")
        return Promise.resolve(
          asArtifact("RejectionContext", 2, { planVersion: 2, feedback: "Use library X", source: "api", mode: "iterate" }),
        );
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 2, previousPlan));
      if (type === "HumanAnswers")
        return Promise.resolve(
          asArtifact("HumanAnswers", 1, { answers: [{ questionId: "q1", answer: "yes" }] }),
        );
      if (type === "ResearchedAnswers")
        return Promise.resolve(
          asArtifact("ResearchedAnswers", 1, {
            summary: "s",
            answers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }],
            completedAt: "2026-01-01T00:00:00Z",
          }),
        );
      if (type === "PlanReview")
        return Promise.resolve(
          asArtifact("PlanReview", 1, {
            summary: "needs work",
            findings: [{ id: "f1", severity: "important", title: "t", details: "d" }],
          }),
        );
      return Promise.resolve(null);
    });
    const newPlan = makePlan({ planVersion: 3, openQuestions: [] });
    plannerAgent.run.mockResolvedValue(newPlan);
    runRepo.update.mockResolvedValue(makeRun({ planVersion: 3 }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview, planVersion: 3 }));

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(expect.anything(), "run-1", {
      planVersionOverride: 3,
      previousPlan,
      humanFeedback: { planVersion: 2, feedback: "Use library X" },
      humanAnswers: [{ questionId: "q1", answer: "yes" }],
      researchedAnswers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }],
      planReviewFindings: {
        summary: "needs work",
        findings: [{ id: "f1", severity: "important", title: "t", details: "d" }],
      },
    });
  });

  it("transitions to HumanClarificationNeeded when the re-plan still has blocking open questions", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Planning }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const blockedPlan = makePlan({
      planVersion: 2,
      openQuestions: [{ id: "q1", question: "Critical?", requiredForExecution: true }],
    });
    plannerAgent.run.mockResolvedValue(blockedPlan);
    runRepo.update.mockResolvedValue(makeRun({ planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 }));

    const result = await svc.runPlanning("run-1");

    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.retryRun", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sets up a worktree when the run has no branchName, then re-plans and hands off to runPlanReview", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, repoRegistry, gitService } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(SENTINEL_PLAN_REVIEW_RESULT);

    const run = makeRun({ state: RunState.Todo, branchName: null, workingDirectory: "/tmp" });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockResolvedValue(null);
    repoRegistry.getRepoByName.mockReturnValue(null); // falls back to getDefaultRepo
    const newPlan = makePlan({ planVersion: 2, openQuestions: [] });
    plannerAgent.run.mockResolvedValue(newPlan);
    runRepo.update
      .mockResolvedValueOnce(
        makeRun({ state: RunState.Todo, workingDirectory: "/tmp/worktree", branchName: "ai/run-1" }),
      )
      .mockResolvedValueOnce(makeRun({ planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    const result = await svc.retryRun("run-1");

    expect(gitService.resolveMainRepoPath).toHaveBeenCalledWith("/tmp");
    expect(gitService.setupRunWorktree).toHaveBeenCalledWith("/tmp", "run-1", "main", "ai/run-1");
    expect(runRepo.update).toHaveBeenCalledWith("run-1", {
      workingDirectory: "/tmp/worktree",
      branchName: "ai/run-1",
    });
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(SENTINEL_PLAN_REVIEW_RESULT);
  });

  it("uses the repo-specific entry (not the default) when getRepoByName resolves one", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, repoRegistry, gitService } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(SENTINEL_PLAN_REVIEW_RESULT);

    runRepo.findById.mockResolvedValue(
      makeRun({ state: RunState.Todo, branchName: null, repo: "special-repo" }),
    );
    artifactRepo.findLatestByType.mockResolvedValue(null);
    repoRegistry.getRepoByName.mockReturnValue({
      name: "special-repo",
      defaultBranch: "develop",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 10,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update
      .mockResolvedValueOnce(makeRun({ state: RunState.Todo }))
      .mockResolvedValueOnce(makeRun({ planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.retryRun("run-1");

    expect(repoRegistry.getDefaultRepo).not.toHaveBeenCalled();
    expect(gitService.setupRunWorktree).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      "develop",
      expect.anything(),
    );
  });

  it("skips the worktree setup entirely when the run already has a branchName", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, gitService } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(SENTINEL_PLAN_REVIEW_RESULT);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Todo, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun());
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("transitions to HumanClarificationNeeded when the re-plan has blocking open questions", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Todo, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Blocking?", requiredForExecution: true }],
      }),
    );
    runRepo.update.mockResolvedValue(makeRun());
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 }));

    const result = await svc.retryRun("run-1");

    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});
