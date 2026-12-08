import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";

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
    state: RunState.PlanReview,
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
    overallVerdict: "changes_requested",
    summary: "Needs work",
    findings: [{ id: "f1", severity: "major", title: "Missing tests", details: "Add tests" }],
    ...overrides,
  } as PlanReview;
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
  const planReviewerAgent = { run: vi.fn() };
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
    linearClient,
    planReviewerAgent,
    planReviserAgent,
  };
}

describe("OrchestratorService.runPlanReview", () => {
  it("changes_requested: posts the review comment and chains into plan revision", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 1 });
    const revisionRun = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });

    const plan = makePlan({ planVersion: 1 });
    const planReview = makePlanReview();
    const revisedPlan = makePlan({ planVersion: 2 });

    runRepo.findById.mockResolvedValueOnce(planReviewRun).mockResolvedValue(revisionRun);
    runRepo.update.mockResolvedValue({ ...revisionRun, planVersion: 2 });

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "PlanReview") return Promise.resolve(makeArtifact({ type, payloadJson: planReview }));
      return Promise.resolve(null);
    });

    planReviewerAgent.run.mockResolvedValue(planReview);
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", disposition: "addressed", note: "Added tests" }] },
      revisedPlan,
    });
    runRepo.updateState.mockResolvedValueOnce(revisionRun).mockResolvedValueOnce(awaitingApprovalRun);

    const result = await svc.runPlanReview("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Missing tests"),
    );
    expect(planReviserAgent.run).toHaveBeenCalledWith(plan, planReview, expect.anything(), "run-1", undefined);
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("throws when no Plan artifact exists", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan, persists the new version, and posts disposition comments", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const revisionRun = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });

    const plan = makePlan({ planVersion: 1 });
    const planReview = makePlanReview();
    const revisedPlan = makePlan({ planVersion: 2 });

    runRepo.findById.mockResolvedValue(revisionRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "PlanReview") return Promise.resolve(makeArtifact({ type, payloadJson: planReview }));
      return Promise.resolve(null);
    });
    runRepo.update.mockResolvedValue({ ...revisionRun, planVersion: 2 });
    runRepo.updateState.mockResolvedValue(awaitingApprovalRun);
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", disposition: "addressed", note: "Added tests" }] },
      revisedPlan,
    });

    const result = await svc.runPlanRevision("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Revised after AI review"),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("passes the operator note to the plan reviser agent", async () => {
    const { deps, runRepo, artifactRepo, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const revisionRun = makeRun({ state: RunState.PlanRevision });
    const plan = makePlan();
    const planReview = makePlanReview();
    const revisedPlan = makePlan({ planVersion: 2 });

    runRepo.findById.mockResolvedValue(revisionRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "PlanReview") return Promise.resolve(makeArtifact({ type, payloadJson: planReview }));
      return Promise.resolve(null);
    });
    runRepo.update.mockResolvedValue(revisionRun);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    planReviserAgent.run.mockResolvedValue({ revision: { dispositions: [] }, revisedPlan });

    await svc.runPlanRevision("run-1", { note: "Please simplify" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      plan,
      planReview,
      expect.anything(),
      "run-1",
      { operatorNote: "Please simplify" },
    );
  });
});

describe("OrchestratorService.runManualReReview", () => {
  it("returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const reReviewRun = makeRun({ state: RunState.PlanReview });
    const backToApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval });

    runRepo.findById.mockResolvedValue(awaitingRun);
    runRepo.updateState.mockResolvedValueOnce(reReviewRun).mockResolvedValueOnce(backToApprovalRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() })) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("also returns to AwaitingPlanApproval (not PlanRevision) when the reviewer requests changes", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const reReviewRun = makeRun({ state: RunState.PlanReview });
    const backToApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval });

    runRepo.findById.mockResolvedValue(awaitingRun);
    runRepo.updateState.mockResolvedValueOnce(reReviewRun).mockResolvedValueOnce(backToApprovalRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() })) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview());

    const result = await svc.runManualReReview("run-1", { note: "double check scope" });

    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "double check scope" },
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("throws when no Plan artifact exists", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("approved verdict: transitions back to AwaitingPlanApproval without revising", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const reReviewRun = makeRun({ state: RunState.PlanReview });
    const backToApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval });

    runRepo.findById.mockResolvedValue(awaitingRun);
    runRepo.updateState.mockResolvedValueOnce(reReviewRun).mockResolvedValueOnce(backToApprovalRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() })) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    const result = await svc.runManualPlanRevision("run-1");

    expect(planReviserAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("changes_requested verdict: transitions to PlanRevision then delegates to runPlanRevision", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const reReviewRun = makeRun({ state: RunState.PlanReview });
    const revisionRun = makeRun({ state: RunState.PlanRevision });
    const backToApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });

    const plan = makePlan({ planVersion: 1 });
    const planReview = makePlanReview();
    const revisedPlan = makePlan({ planVersion: 2 });

    runRepo.findById.mockResolvedValueOnce(awaitingRun).mockResolvedValue(revisionRun);
    runRepo.updateState
      .mockResolvedValueOnce(reReviewRun) // RE_REVIEW_REQUESTED
      .mockResolvedValueOnce(revisionRun) // PLAN_REVIEW_CHANGES_REQUESTED
      .mockResolvedValueOnce(backToApprovalRun); // PLAN_REVISED (inside runPlanRevision)
    runRepo.update.mockResolvedValue({ ...revisionRun, planVersion: 2 });
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "PlanReview") return Promise.resolve(makeArtifact({ type, payloadJson: planReview }));
      return Promise.resolve(null);
    });
    planReviewerAgent.run.mockResolvedValue(planReview);
    planReviserAgent.run.mockResolvedValue({ revision: { dispositions: [] }, revisedPlan });

    const result = await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      plan,
      planReview,
      expect.anything(),
      "run-1",
      { operatorNote: "tighten scope" },
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });
});
