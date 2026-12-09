import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: "https://linear.app/x",
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.Planning,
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

function makePlanReview(overrides: Partial<PlanReview> = {}): PlanReview {
  return {
    reviewId: "rev-1",
    overallVerdict: "approved",
    summary: "Looks good",
    findings: [],
    ...overrides,
  };
}

function buildDeps(initialRun: Run, overrides: Record<string, unknown> = {}) {
  const store = new Map<string, Run>([[initialRun.id, initialRun]]);

  const runRepo = {
    findById: vi.fn().mockImplementation((id: string) => Promise.resolve(store.get(id) ?? null)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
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
    state: "Planning",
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

  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlan({ planVersion: 2 })) };
  const planReviewerAgent = { run: vi.fn().mockResolvedValue(makePlanReview()) };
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
    planReviewerAgent,
    planReviserAgent,
    logger,
  };
}

describe("OrchestratorService.runPlanning", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects with 'Run not found' when the run does not exist", async () => {
    const { deps } = buildDeps(makeRun());
    (deps.runRepo.findById as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanning("missing")).rejects.toThrow("Run not found: missing");
  });

  it("re-plans using prior rejection/human-answer/research/review artifacts and proceeds to plan review", async () => {
    const run = makeRun({ planVersion: 1 });
    const { deps, artifactRepo, plannerAgent } = buildDeps(run);

    const previousPlan = makePlan({ planVersion: 1 });
    const rejectionContext = {
      planVersion: 1,
      feedback: "please simplify",
      source: "api" as const,
      mode: "iterate" as const,
    };
    const humanAnswers = { answers: [{ questionId: "q1", answer: "staging" }] };
    const researchedAnswers = {
      answers: [{ questionId: "q2", answer: "ok", confidence: "high" as const }],
    };
    const planReview = { summary: "needs work", findings: [] };

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      switch (type) {
        case "RejectionContext":
          return Promise.resolve({ payloadJson: rejectionContext });
        case "Plan":
          return Promise.resolve({ payloadJson: previousPlan });
        case "HumanAnswers":
          return Promise.resolve({ payloadJson: humanAnswers });
        case "ResearchedAnswers":
          return Promise.resolve({ payloadJson: researchedAnswers });
        case "PlanReview":
          return Promise.resolve({ payloadJson: planReview });
        default:
          return Promise.resolve(null);
      }
    });

    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 2,
        previousPlan,
        humanFeedback: { planVersion: 1, feedback: "please simplify" },
        humanAnswers: humanAnswers.answers,
        researchedAnswers: researchedAnswers.answers,
        planReviewFindings: { summary: "needs work", findings: [] },
      }),
    );
  });

  it("pauses for clarification instead of calling runPlanReview when blocking questions remain", async () => {
    const run = makeRun();
    const { deps, plannerAgent } = buildDeps(run);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.runPlanning("run-1");

    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.retryRun", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sets up a new worktree when the run has no branch yet", async () => {
    const run = makeRun({ branchName: null, state: RunState.Todo });
    const { deps, gitService, runRepo } = buildDeps(run);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).toHaveBeenCalledOnce();
    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ workingDirectory: "/tmp/worktree", branchName: "ai/run-1" }),
    );
  });

  it("skips worktree setup when the run already has a branch", async () => {
    const run = makeRun({ branchName: "ai/run-1", state: RunState.Todo });
    const { deps, gitService } = buildDeps(run);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("pauses for clarification instead of calling runPlanReview when blocking questions remain", async () => {
    const run = makeRun({ branchName: "ai/run-1", state: RunState.Todo });
    const { deps, plannerAgent } = buildDeps(run);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.retryRun("run-1");

    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.runPlanReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when there is no Plan artifact for the run", async () => {
    const { deps } = buildDeps(makeRun({ state: RunState.PlanReview }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
  });

  it("on approval, transitions to AwaitingPlanApproval and posts the plan summary", async () => {
    const run = makeRun({ state: RunState.PlanReview });
    const { deps, artifactRepo, linearClient, planReviewerAgent } = buildDeps(run);
    const plan = makePlan({ planVersion: 1 });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: plan }) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview({ overallVerdict: "approved" }));

    const svc = new OrchestratorService(deps as never);
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision");

    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI plan review: approved"),
    );
    expect(runPlanRevisionSpy).not.toHaveBeenCalled();
  });

  it("on changes requested, transitions to PlanRevision and delegates to runPlanRevision", async () => {
    const run = makeRun({ state: RunState.PlanReview });
    const { deps, artifactRepo, linearClient, planReviewerAgent } = buildDeps(run);
    const plan = makePlan({ planVersion: 1 });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: plan }) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [{ id: "f1", severity: "high", title: "Missing tests", details: "..." }],
      }),
    );

    const svc = new OrchestratorService(deps as never);
    const revisedRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(revisedRun);

    const result = await svc.runPlanReview("run-1");

    expect(runPlanRevisionSpy).toHaveBeenCalledWith("run-1");
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Changes Requested"),
    );
    expect(result).toBe(revisedRun);
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  beforeEach(() => vi.clearAllMocks());

  it("revises the plan, bumps the version, transitions to AwaitingPlanApproval, and posts dispositions", async () => {
    const run = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    const { deps, artifactRepo, planReviserAgent, linearClient, runRepo } = buildDeps(run);
    const plan = makePlan({ planVersion: 1 });
    const planReview = makePlanReview({ overallVerdict: "changes_requested" });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: plan });
      if (type === "PlanReview") return Promise.resolve({ payloadJson: planReview });
      return Promise.resolve(null);
    });
    const revisedPlan = makePlan({ planVersion: 2 });
    planReviserAgent.run.mockResolvedValue({
      revision: {
        dispositions: [{ findingId: "f1", status: "addressed", rationale: "fixed it" }],
      },
      revisedPlan,
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanRevision("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Plan Revision Dispositions"),
    );
  });

  it("passes an operator note through to the plan reviser agent when provided", async () => {
    const run = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    const { deps, artifactRepo, planReviserAgent } = buildDeps(run);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [] },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanRevision("run-1", { note: "please hurry" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
      expect.anything(),
      "run-1",
      { operatorNote: "please hurry" },
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when there is no Plan artifact for the run", async () => {
    const { deps } = buildDeps(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("records the approved plan version, transitions to Implementing, and posts a plain approval comment", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 3 });
    const { deps, artifactRepo, runRepo, linearClient } = buildDeps(run);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan({ planVersion: 3 }) }) : null,
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 3 });
    expect(result.state).toBe(RunState.Implementing);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "Plan v3 approved. Starting implementation...",
    );
  });

  it("includes the operator note in the approval comment when provided", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 3 });
    const { deps, artifactRepo, linearClient } = buildDeps(run);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan({ planVersion: 3 }) }) : null,
    );

    const svc = new OrchestratorService(deps as never);
    await svc.approvePlan("run-1", { note: "ship it fast" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("approved with operator note"),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("ship it fast"));
  });
});
