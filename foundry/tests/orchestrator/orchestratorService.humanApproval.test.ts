import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, Artifact, ArtifactType } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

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
    planVersion: 3,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wt",
    latestArtifactVersion: 3,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 3,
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

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 3,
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

function buildDeps(run: Run, artifacts: Partial<Record<ArtifactType, unknown>> = {}) {
  const runRepo = makeFakeRunRepo(run);
  const artifactRepo = makeFakeArtifactRepo(artifacts);
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };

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
  const planReviewerAgent = { run: vi.fn() };
  const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };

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
    planReviewerAgent,
    planReviserAgent: { run: vi.fn() },
    executorAgent: { run: vi.fn() },
    reviewerAgent: { run: vi.fn() },
    remediationAgent: { run: vi.fn() },
    logger,
    dashboardEmitter: undefined,
    distillationAgent,
  };

  return { deps, runRepo, artifactRepo, eventRepo, linearClient, planReviewerAgent, distillationAgent, logger };
}

describe("OrchestratorService.runManualReReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps, planReviewerAgent, runRepo } = buildDeps(run, { Plan: plan });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "approved",
      summary: "ok",
      findings: [],
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(runRepo.getCurrent().state).toBe(RunState.AwaitingPlanApproval);
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("still returns to AwaitingPlanApproval (not PlanRevision) when the reviewer requests changes", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps, planReviewerAgent, runRepo } = buildDeps(run, { Plan: plan });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [{ id: "f1", severity: "important", type: "x", title: "t", details: "d" }],
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(runRepo.getCurrent().state).toBe(RunState.AwaitingPlanApproval);
  });

  it("forwards the operator note to the plan reviewer agent", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps, planReviewerAgent } = buildDeps(run, { Plan: plan });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "approved",
      summary: "ok",
      findings: [],
    });
    const svc = new OrchestratorService(deps as never);

    await svc.runManualReReview("run-1", { note: "double-check auth" });

    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      { operatorNote: "double-check auth" },
    );
  });

  it("throws when there is no plan artifact", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const { deps, planReviewerAgent } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
    expect(planReviewerAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does nothing further when the reviewer approves the plan as-is", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps, planReviewerAgent, logger } = buildDeps(run, { Plan: plan });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "approved",
      summary: "ok",
      findings: [],
    });
    const svc = new OrchestratorService(deps as never);
    const planRevisionSpy = vi.spyOn(svc, "runPlanRevision");

    const result = await svc.runManualPlanRevision("run-1");

    expect(planRevisionSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", verdict: "approved" }),
      "Manual plan revision: reviewer approved, no revision needed",
    );
  });

  it("delegates to runPlanRevision (forwarding the operator note) when changes are requested", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps, planReviewerAgent } = buildDeps(run, { Plan: plan });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [{ id: "f1", severity: "important", type: "x", title: "t", details: "d" }],
    });
    const svc = new OrchestratorService(deps as never);
    const revisedRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 4 });
    const planRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(revisedRun);

    const result = await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(planRevisionSpy).toHaveBeenCalledWith("run-1", { note: "tighten scope" });
    expect(result).toBe(revisedRun);
  });

  it("calls runPlanRevision with undefined opts when no note is given and changes are requested", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan();
    const { deps, planReviewerAgent } = buildDeps(run, { Plan: plan });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [],
    });
    const svc = new OrchestratorService(deps as never);
    const planRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(run);

    await svc.runManualPlanRevision("run-1");

    expect(planRevisionSpy).toHaveBeenCalledWith("run-1", undefined);
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("runs distillation, transitions to Done, and posts a completion comment", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps, distillationAgent, linearClient, runRepo } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(distillationAgent.run).toHaveBeenCalledWith("run-1", expect.objectContaining({ id: "run-1" }));
    expect(runRepo.getCurrent().state).toBe(RunState.Done);
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Done"));
    expect(result.state).toBe(RunState.Done);
  });

  it("still completes the run when distillation throws (best-effort, logged and ignored)", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps, distillationAgent, logger, runRepo } = buildDeps(run, {});
    distillationAgent.run.mockRejectedValue(new Error("distillation blew up"));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distillation blew up" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
    expect(runRepo.getCurrent().state).toBe(RunState.Done);
    expect(result.state).toBe(RunState.Done);
  });

  it("completes the run when no distillation agent is configured", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps, runRepo } = buildDeps(run, {});
    (deps as { distillationAgent?: unknown }).distillationAgent = undefined;
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(runRepo.getCurrent().state).toBe(RunState.Done);
    expect(result.state).toBe(RunState.Done);
  });
});
