import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, ArtifactType } from "../../src/domain/types.js";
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
    reviewId: "pr-1",
    summary: "Looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function asArtifact(type: ArtifactType, version: number, payloadJson: unknown): Artifact {
  return {
    id: `artifact-${type}-${version}`,
    runId: "run-1",
    type,
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt: new Date(),
  };
}

interface Store {
  state: RunState;
  run: Run;
  artifacts: Artifact[];
}

function buildDeps(store: Store) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve({ ...store.run, state: store.state })),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) => {
      store.state = state;
      return Promise.resolve({ ...store.run, state });
    }),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve({ ...store.run, state: store.state });
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params.type as ArtifactType, params.version, params.payloadJson);
      store.artifacts.push(a);
      return Promise.resolve(a);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...store.artifacts])),
    findLatestByType: vi.fn().mockImplementation((_runId: string, type: string) => {
      const matching = store.artifacts.filter((a) => a.type === type);
      if (matching.length === 0) return Promise.resolve(null);
      return Promise.resolve(matching.reduce((best, cur) => (cur.version > best.version ? cur : best)));
    }),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-1" }),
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
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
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
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    gitService,
    logger,
  };
}

describe("OrchestratorService.runPlanReview", () => {
  it("approved verdict transitions to AwaitingPlanApproval and posts a comment", async () => {
    const store: Store = {
      state: RunState.PlanReview,
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, planReviewerAgent, linearClient } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlanReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI plan review: approved"),
    );
  });

  it("changes_requested verdict starts plan revision and ends at AwaitingPlanApproval", async () => {
    const store: Store = {
      state: RunState.PlanReview,
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, planReviewerAgent, planReviserAgent, linearClient } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [
          {
            id: "f1",
            severity: "important",
            type: "gap",
            title: "Missing step",
            details: "Need a migration step",
          },
        ],
      }),
    );
    (planReviserAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "pr-1",
        dispositions: [{ findingId: "f1", status: "accepted", rationale: "Added the step" }],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanReview("run-1");

    expect(planReviserAgent.run).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Revised after AI review"),
    );
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan and records PLAN_REVISED, including an operator note when given", async () => {
    const store: Store = {
      state: RunState.PlanRevision,
      run: makeRun({ state: RunState.PlanRevision }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact(
          "PlanReview",
          1,
          makePlanReview({ overallVerdict: "changes_requested" }),
        ),
      ],
    };
    const { deps, planReviserAgent, eventRepo } = buildDeps(store);
    (planReviserAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "pr-1",
        dispositions: [{ findingId: "f1", status: "accepted", rationale: "ok" }],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanRevision("run-1", { note: "please hurry" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "please hurry" },
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const types = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(types).toContain(RunEvent.PLAN_REVISED);
  });

  it("omits the operator note argument when none is given", async () => {
    const store: Store = {
      state: RunState.PlanRevision,
      run: makeRun({ state: RunState.PlanRevision }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("PlanReview", 1, makePlanReview({ overallVerdict: "changes_requested" })),
      ],
    };
    const { deps, planReviserAgent } = buildDeps(store);
    (planReviserAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "pr-1",
        dispositions: [],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanRevision("run-1");

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      undefined,
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("records approvedPlanVersion, transitions to Implementing, and posts a plain comment", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, linearClient } = buildDeps(store);

    const svc = new OrchestratorService(deps as never);
    const result = await svc.approvePlan("run-1");

    expect(result.state).toBe(RunState.Implementing);
    expect(result.approvedPlanVersion).toBe(1);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Plan v1 approved. Starting implementation"),
    );
  });

  it("includes the operator note in the approval comment when given", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, linearClient } = buildDeps(store);

    const svc = new OrchestratorService(deps as never);
    await svc.approvePlan("run-1", { note: "ship it fast" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("ship it fast"),
    );
  });

  it("throws when no Plan artifact exists for the run", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runManualReReview", () => {
  it("approved verdict transitions through RE_REVIEW_REQUESTED then PLAN_REVIEW_APPROVED", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, planReviewerAgent, eventRepo } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlanReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runManualReReview("run-1", { note: "double check" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "double check" },
    );
    const types = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(types).toContain(RunEvent.RE_REVIEW_REQUESTED);
    expect(types).toContain(RunEvent.PLAN_REVIEW_APPROVED);
  });

  it("changes_requested verdict still returns to AwaitingPlanApproval (human retains control)", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, planReviewerAgent } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlanReview({ overallVerdict: "changes_requested" }),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("throws when no Plan artifact exists", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("approved verdict stays at AwaitingPlanApproval without revising", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, planReviewerAgent, planReviserAgent } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlanReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runManualPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(planReviserAgent.run).not.toHaveBeenCalled();
  });

  it("changes_requested verdict runs plan revision with the operator note", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan()), asArtifact("PlanReview", 1, makePlanReview())],
    };
    const { deps, planReviewerAgent, planReviserAgent } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [
          { id: "f1", severity: "nit", type: "style", title: "nit", details: "detail" },
        ],
      }),
    );
    (planReviserAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "pr-1",
        dispositions: [],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "tighten scope" },
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("throws when no Plan artifact exists", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runPlanning (retry planning)", () => {
  it("re-plans using prior rejection context, human answers, researched answers and plan review findings", async () => {
    const store: Store = {
      state: RunState.Planning,
      run: makeRun({ state: RunState.Planning, planVersion: 1 }),
      artifacts: [
        asArtifact("RejectionContext", 1, {
          planVersion: 1,
          feedback: "needs rework",
          source: "api",
          mode: "iterate",
        }),
        asArtifact("Plan", 1, makePlan()),
        asArtifact("HumanAnswers", 1, { answers: [{ questionId: "q1", answer: "yes" }] }),
        asArtifact("ResearchedAnswers", 1, {
          summary: "s",
          answers: [
            { questionId: "q1", question: "q?", answer: "a", confidence: "high" },
          ],
          completedAt: new Date().toISOString(),
        }),
        asArtifact("PlanReview", 1, makePlanReview()),
      ],
    };
    const { deps, plannerAgent, planReviewerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan({ planVersion: 2 }));
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlanReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 2,
        previousPlan: expect.objectContaining({ planVersion: 1 }),
        humanFeedback: { planVersion: 1, feedback: "needs rework" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: expect.any(Array),
        planReviewFindings: expect.objectContaining({ summary: "Looks good" }),
      }),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("pauses for clarification again when the re-plan still has blocking questions", async () => {
    const store: Store = {
      state: RunState.Planning,
      run: makeRun({ state: RunState.Planning, planVersion: 1 }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
    };
    const { deps, plannerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "still unclear", requiredForExecution: true }],
      }),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanning("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.retryRun", () => {
  it("sets up a new worktree when the run has no branch name yet", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo, branchName: null, planVersion: 1 }),
      artifacts: [],
    };
    const { deps, gitService, plannerAgent, planReviewerAgent, artifactRepo } = buildDeps(store);
    // Exercise the `getRepoByName() ?? getDefaultRepo()` fallback: no entry for
    // this run's repo name, so the default repo configuration must be used.
    (deps.repoRegistry.getRepoByName as ReturnType<typeof vi.fn>).mockReturnValue(null);
    (deps.repoRegistry.getDefaultRepo as ReturnType<typeof vi.fn>).mockReturnValue({
      name: "default-repo",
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
    });
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const plan = makePlan({ planVersion: 1 });
      await artifactRepo.create({
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: plan,
        rawText: "{}",
      });
      return plan;
    });
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlanReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.retryRun("run-1");

    expect(deps.repoRegistry.getDefaultRepo).toHaveBeenCalled();
    expect(gitService.setupRunWorktree).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("skips worktree setup when a branch already exists, and pauses on blocking questions", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo, branchName: "ai/run-1", planVersion: 1 }),
      artifacts: [],
    };
    const { deps, gitService, plannerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 1,
        openQuestions: [{ id: "q1", question: "need input", requiredForExecution: true }],
      }),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});
