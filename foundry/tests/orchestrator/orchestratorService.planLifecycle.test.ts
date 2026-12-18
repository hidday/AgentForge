import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact } from "../../src/domain/types.js";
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
    version: 1,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function buildDeps() {
  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn(),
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
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
  };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: null, blockers: [] }),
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
    setupRunWorktree: vi.fn().mockResolvedValue({ worktreePath: "/tmp/wt", branchName: "ai/run-1" }),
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
    postExecutionReportUpdate: vi.fn(),
  };
  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlan()) };
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] }),
  };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const dashboardEmitter = {
    emitStateChanged: vi.fn(),
    emitArtifactCreated: vi.fn(),
    emitRunCreated: vi.fn(),
    emitQuestionsAnswered: vi.fn(),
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
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    logger,
    dashboardEmitter,
  };

  return {
    deps,
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    gitService,
    repoRegistry,
    logger,
  };
}

describe("OrchestratorService.runPlanning", () => {
  beforeEach(() => vi.clearAllMocks());

  it("increments planVersion, persists no new TaskBundle when one already exists, and proceeds to plan review when there are no blocking questions", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Planning, planVersion: 2 });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValue(makeRun({ ...run, planVersion: 3 }));
    runRepo.updateState.mockImplementation((_id: string, state: RunState) =>
      Promise.resolve(makeRun({ ...run, state })),
    );
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "TaskBundle") return Promise.resolve(makeArtifact({ type: "TaskBundle" }));
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3 }));
    const svc = new OrchestratorService(deps as never);
    const reviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(run);

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ planVersionOverride: 3 }),
    );
    // TaskBundle already existed -- must not create another one.
    expect(artifactRepo.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "TaskBundle" }),
    );
    expect(reviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("injects humanFeedback, humanAnswers, researchedAnswers and planReviewFindings from existing artifacts", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Planning, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValue(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState.mockImplementation((_id: string, state: RunState) =>
      Promise.resolve(makeRun({ ...run, state })),
    );

    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "RejectionContext") {
        return Promise.resolve(
          makeArtifact({
            type: "RejectionContext",
            payloadJson: { planVersion: 1, feedback: "use oauth", source: "api", mode: "iterate" },
          }),
        );
      }
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      if (type === "HumanAnswers") {
        return Promise.resolve(
          makeArtifact({ type: "HumanAnswers", payloadJson: { answers: [{ questionId: "q1", answer: "a1" }] } }),
        );
      }
      if (type === "ResearchedAnswers") {
        return Promise.resolve(
          makeArtifact({
            type: "ResearchedAnswers",
            payloadJson: {
              summary: "s",
              answers: [{ questionId: "q2", question: "q", answer: "a", confidence: "high" }],
              completedAt: new Date().toISOString(),
            },
          }),
        );
      }
      if (type === "PlanReview") {
        return Promise.resolve(
          makeArtifact({
            type: "PlanReview",
            payloadJson: { summary: "review summary", findings: [] },
          }),
        );
      }
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(run);

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 2,
        humanFeedback: { planVersion: 1, feedback: "use oauth" },
        humanAnswers: [{ questionId: "q1", answer: "a1" }],
        researchedAnswers: [{ questionId: "q2", question: "q", answer: "a", confidence: "high" }],
        planReviewFindings: { summary: "review summary", findings: [] },
      }),
    );
  });

  it("pauses for human clarification instead of plan review when the plan has blocking open questions", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Planning, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValue(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.HumanClarificationNeeded }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which DB?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);
    const reviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.runPlanning("run-1");

    expect(reviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const clarificationEvent = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.NEEDS_HUMAN_CLARIFICATION,
    );
    expect(clarificationEvent).toBeDefined();
    expect(
      (clarificationEvent![0] as { payloadJson: { blockingQuestions: { id: string }[] } }).payloadJson
        .blockingQuestions,
    ).toEqual([{ id: "q1", question: "Which DB?" }]);
  });
});

describe("OrchestratorService.retryRun", () => {
  beforeEach(() => vi.clearAllMocks());

  /** Simulates persistence: update()/updateState() accumulate onto a tracked run row. */
  function trackRun(runRepo: ReturnType<typeof buildDeps>["runRepo"], initial: Run) {
    let currentRun = initial;
    runRepo.findById.mockImplementation(() => Promise.resolve(currentRun));
    runRepo.update.mockImplementation((_id: string, data: Partial<Run>) => {
      currentRun = { ...currentRun, ...data };
      return Promise.resolve(currentRun);
    });
    runRepo.updateState.mockImplementation((_id: string, state: RunState) => {
      currentRun = { ...currentRun, state };
      return Promise.resolve(currentRun);
    });
    return () => currentRun;
  }

  it("sets up a fresh worktree when the run has no branchName yet", async () => {
    const { deps, runRepo, artifactRepo, gitService, repoRegistry, plannerAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Todo, branchName: null, planVersion: 1 }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockImplementation(async (id: string) => svc.getRunRepo().findById(id) as never);

    await svc.retryRun("run-1");

    expect(repoRegistry.getRepoByName).toHaveBeenCalledWith("test-repo");
    expect(gitService.setupRunWorktree).toHaveBeenCalled();
    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ branchName: "ai/run-1", workingDirectory: "/tmp/wt" }),
    );
  });

  it("skips worktree setup when the run already has a branchName", async () => {
    const { deps, runRepo, artifactRepo, gitService, plannerAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Todo, branchName: "ai/existing", planVersion: 1 }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockImplementation(async (id: string) => svc.getRunRepo().findById(id) as never);

    await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("pauses for clarification when the re-plan still has blocking questions", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Todo, branchName: "ai/existing", planVersion: 1 }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(
      makePlan({ openQuestions: [{ id: "q1", question: "?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);
    const reviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.retryRun("run-1");

    expect(reviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.runPlanReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when no Plan artifact exists for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });

  it("transitions to AwaitingPlanApproval and posts an approval comment when the plan reviewer approves", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.PlanReview });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() })) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("approved"),
    );
  });

  it("delegates to runPlanRevision when the plan reviewer requests changes", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.PlanReview });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.PlanRevision }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() })) : Promise.resolve(null),
    );
    const review = {
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [{ id: "f1", severity: "major", title: "Issue", details: "details" }],
    };
    planReviewerAgent.run.mockResolvedValue(review);
    const svc = new OrchestratorService(deps as never);
    const revisionSpy = vi
      .spyOn(svc, "runPlanRevision")
      .mockResolvedValue(makeRun({ ...run, state: RunState.AwaitingPlanApproval }));

    const result = await svc.runPlanReview("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("Changes Requested"),
    );
    expect(revisionSpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  beforeEach(() => vi.clearAllMocks());

  it("revises the plan, transitions to AwaitingPlanApproval, and posts a combined comment", async () => {
    const { deps, runRepo, artifactRepo, planReviserAgent, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValue(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.AwaitingPlanApproval, planVersion: 2 }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      if (type === "PlanReview")
        return Promise.resolve(makeArtifact({ type: "PlanReview", payloadJson: { summary: "s", findings: [] } }));
      return Promise.resolve(null);
    });
    const revisedPlan = makePlan({ planVersion: 2 });
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", status: "addressed", rationale: "fixed it" }] },
      revisedPlan,
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanRevision("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("Plan Revision Dispositions"),
    );
  });

  it("forwards an operator note to the plan reviser agent", async () => {
    const { deps, runRepo, artifactRepo, planReviserAgent } = buildDeps();
    const run = makeRun({ state: RunState.PlanRevision });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockResolvedValue(null);
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [] },
      revisedPlan: makePlan(),
    });
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision("run-1", { note: "please simplify" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      undefined,
      undefined,
      expect.anything(),
      "run-1",
      { operatorNote: "please simplify" },
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when no Plan artifact exists", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow(/No plan artifact found/);
  });

  it("records approvedPlanVersion, transitions to Implementing, and posts a plain approval comment with no note", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan"
        ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan({ planVersion: 2 }) }))
        : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(makeRun({ ...run, approvedPlanVersion: 2 }));
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, approvedPlanVersion: 2, state: RunState.Implementing }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 2 });
    expect(result.state).toBe(RunState.Implementing);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      "Plan v2 approved. Starting implementation...",
    );
  });

  it("includes the operator note in the approval comment and the transition payload", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan"
        ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan({ planVersion: 1 }) }))
        : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(makeRun({ ...run, approvedPlanVersion: 1 }));
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, approvedPlanVersion: 1, state: RunState.Implementing }));
    const svc = new OrchestratorService(deps as never);

    await svc.approvePlan("run-1", { note: "ship it fast" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("ship it fast"),
    );
    const eventCall = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.PLAN_APPROVED,
    );
    expect((eventCall![0] as { payloadJson: { note?: string } }).payloadJson.note).toBe("ship it fast");
  });
});
