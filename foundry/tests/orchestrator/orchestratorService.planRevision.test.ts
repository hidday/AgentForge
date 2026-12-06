import { describe, it, expect, vi, afterEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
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
    state: RunState.PlanRevision,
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

function makePlanReview(overrides: Partial<PlanReview> = {}): PlanReview {
  return {
    reviewId: "pr-1",
    summary: "Needs tweaks",
    findings: [
      {
        id: "f1",
        severity: "important",
        type: "gap",
        title: "Missing step",
        details: "Add a step for X",
      },
    ],
    overallVerdict: "changes_requested",
    ...overrides,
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
    setupRunWorktree: vi.fn(),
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
    eventRepo,
    linearClient,
    planReviserAgent,
    planReviewerAgent,
  };
}

describe("OrchestratorService.runPlanRevision", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("revises the plan, persists the new planVersion, transitions to AwaitingPlanApproval, and posts plan + disposition comments", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.PlanRevision });
    const plan = makePlan({ planVersion: 1 });
    const planReview = makePlanReview();
    const revisedPlan = makePlan({ planVersion: 2, summary: "Revised summary" });

    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, plan));
      if (type === "PlanReview") return Promise.resolve(asArtifact("PlanReview", 1, planReview));
      return Promise.resolve(null);
    });
    planReviserAgent.run.mockResolvedValue({
      revision: {
        dispositions: [
          { findingId: "f1", status: "accepted", rationale: "Good catch, added the step" },
        ],
      },
      revisedPlan,
    });
    runRepo.update.mockResolvedValue(makeRun({ planVersion: 2 }));
    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    runRepo.updateState.mockResolvedValue(awaitingRun);

    const result = await svc.runPlanRevision("run-1");

    expect(planReviserAgent.run).toHaveBeenCalledWith(plan, planReview, expect.anything(), "run-1", undefined);
    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AwaitingPlanApproval);

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("Revised after AI review");
    expect(comment).toContain("Plan Revision Dispositions");
    expect(comment).toContain("f1");
    expect(comment).toContain("Good catch, added the step");

    expect(result).toBe(awaitingRun);
  });

  it("passes an operator note through to the plan reviser agent", async () => {
    const { deps, runRepo, artifactRepo, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
      if (type === "PlanReview") return Promise.resolve(asArtifact("PlanReview", 1, makePlanReview()));
      return Promise.resolve(null);
    });
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [] },
      revisedPlan: makePlan({ planVersion: 2 }),
    });
    runRepo.update.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    await svc.runPlanRevision("run-1", { note: "watch out for edge cases" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "watch out for edge cases" },
    );
  });
});

describe("OrchestratorService.runManualReReview", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("always returns to AwaitingPlanApproval when the plan reviewer approves", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({
      overallVerdict: "approved",
      summary: "Looks good",
      findings: [],
    });

    // First transition: AwaitingPlanApproval -> PlanReview (RE_REVIEW_REQUESTED)
    // Second transition: PlanReview -> AwaitingPlanApproval (PLAN_REVIEW_APPROVED)
    const planReviewRun = makeRun({ state: RunState.PlanReview });
    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.updateState.mockResolvedValueOnce(planReviewRun).mockResolvedValueOnce(awaitingRun);

    const result = await svc.runManualReReview("run-1");

    const eventTypes = (
      deps.eventRepo.create as ReturnType<typeof vi.fn>
    ).mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).toContain(RunEvent.RE_REVIEW_REQUESTED);
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_APPROVED);
    expect(result).toBe(awaitingRun);
  });

  it("also returns to AwaitingPlanApproval when the plan reviewer requests changes (does not auto-chain into revision)", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision");

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview());

    const planReviewRun = makeRun({ state: RunState.PlanReview });
    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.updateState.mockResolvedValueOnce(planReviewRun).mockResolvedValueOnce(awaitingRun);

    const result = await svc.runManualReReview("run-1", { note: "double check perf" });

    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "double check perf" },
    );
    // Manual re-review never calls runPlanRevision -- it always lands back on the human.
    expect(runPlanRevisionSpy).not.toHaveBeenCalled();
    expect(result).toBe(awaitingRun);

    const eventCall = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.RE_REVIEW_REQUESTED,
    );
    expect((eventCall![0] as { payloadJson: Record<string, unknown> }).payloadJson).toMatchObject({
      trigger: "re-review",
      note: "double check perf",
    });
  });

  it("throws when there is no Plan artifact", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("when the plan reviewer approves: transitions to AwaitingPlanApproval without revising and returns that run", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision");

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({
      overallVerdict: "approved",
      summary: "Fine",
      findings: [],
    });

    const planReviewRun = makeRun({ state: RunState.PlanReview });
    const awaitingRun = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.updateState.mockResolvedValueOnce(planReviewRun).mockResolvedValueOnce(awaitingRun);

    const result = await svc.runManualPlanRevision("run-1");

    expect(runPlanRevisionSpy).not.toHaveBeenCalled();
    expect(result).toBe(awaitingRun);
  });

  it("when the plan reviewer requests changes: hands off to runPlanRevision and returns its result", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const revisedRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(revisedRun);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    const result = await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(runPlanRevisionSpy).toHaveBeenCalledWith("run-1", { note: "tighten scope" });
    expect(result).toBe(revisedRun);
  });

  it("passes no opts to runPlanRevision when no note was given", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanRevisionSpy = vi
      .spyOn(svc, "runPlanRevision")
      .mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.runManualPlanRevision("run-1");

    expect(runPlanRevisionSpy).toHaveBeenCalledWith("run-1", undefined);
  });

  it("throws when there is no Plan artifact", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});
