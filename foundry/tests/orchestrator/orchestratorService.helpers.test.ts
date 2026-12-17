import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, SkillDocument } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";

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
    prNumber: 42,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/repo",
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
    summary: "Summary",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "All green.",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Looks ok",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeSkill(overrides: Partial<SkillDocument> = {}): SkillDocument {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "Use OAuth2",
    description: "Prefer OAuth2 flows",
    taskCategory: "auth",
    skillMarkdown: "# Use OAuth2",
    utilityScore: 0.8,
    lastUsedAt: new Date(),
    ...overrides,
  };
}

function asArtifact(overrides: { type: string; version: number; payloadJson: unknown }): Artifact {
  return {
    id: `artifact-${overrides.type}-${overrides.version}`,
    runId: "run-1",
    type: overrides.type as Artifact["type"],
    version: overrides.version,
    payloadJson: overrides.payloadJson,
    rawText: JSON.stringify(overrides.payloadJson),
    createdAt: new Date(),
  };
}

interface EventRecord {
  id: string;
  runId: string;
  eventType: string;
  source: string;
  payloadJson?: unknown;
  createdAt: Date;
}

interface TestStore {
  run: Run;
  artifacts: Artifact[];
  events: EventRecord[];
}

function buildDeps(store: TestStore, overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve(store.run)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.run = { ...store.run, state: newState };
      return Promise.resolve(store.run);
    }),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve(store.run);
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params);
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
    create: vi.fn().mockImplementation((params: { eventType: string; source: string; payloadJson?: unknown }) => {
      const e: EventRecord = {
        id: `event-${store.events.length + 1}`,
        runId: "run-1",
        eventType: params.eventType,
        source: params.source,
        payloadJson: params.payloadJson,
        createdAt: new Date(),
      };
      store.events.push(e);
      return Promise.resolve(e);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...store.events])),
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
    getPRDiff: vi.fn().mockResolvedValue("diff"),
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
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const plannerAgent = {
    run: vi.fn().mockImplementation((_bundle: unknown, _runId: string, opts?: { planVersionOverride?: number }) => {
      const plan = makePlan(opts?.planVersionOverride ? { planVersion: opts.planVersionOverride } : {});
      store.artifacts.push(asArtifact({ type: "Plan", version: plan.planVersion, payloadJson: plan }));
      return Promise.resolve(plan);
    }),
  };
  const planReviewerAgent = { run: vi.fn().mockResolvedValue(makePlanReview()) };
  const planReviserAgent = {
    run: vi.fn().mockImplementation((plan: Plan) => {
      const revisedPlan = makePlan({ planVersion: plan.planVersion + 1 });
      store.artifacts.push(
        asArtifact({ type: "Plan", version: revisedPlan.planVersion, payloadJson: revisedPlan }),
      );
      return Promise.resolve({
        revision: {
          dispositions: [{ findingId: "f1", status: "addressed", rationale: "Fixed" }],
        },
        revisedPlan,
      });
    }),
  };
  const executorAgent = {
    run: vi.fn().mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 }),
  };
  const reviewerAgent = {
    run: vi.fn().mockImplementation(() => {
      const review = makeReview();
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return Promise.resolve(review);
    }),
  };
  const remediationAgent = { run: vi.fn() };
  const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
  const answerResearcherAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn().mockResolvedValue({ worktreePath: "/repo/worktree", branchName: "ai/run-1" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/repo"),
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
      distillationAgent,
      answerResearcherAgent,
      logger,
      dashboardEmitter,
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    repoRegistry,
    gitService,
    logger,
    plannerAgent,
    planReviewerAgent,
    reviewerAgent,
    executorAgent,
    distillationAgent,
    answerResearcherAgent,
  };
}

describe("OrchestratorService simple getters", () => {
  it("exposes the injected repositories and client as-is", () => {
    const store: TestStore = { run: makeRun(), artifacts: [], events: [] };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    expect(svc.getRunRepo()).toBe(built.runRepo);
    expect(svc.getArtifactRepo()).toBe(built.artifactRepo);
    expect(svc.getEventRepo()).toBe(built.eventRepo);
    expect(svc.getLinearClient()).toBe(built.linearClient);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });

  it("exposes the agentSkillRepo when one is configured", () => {
    const store: TestStore = { run: makeRun(), artifacts: [], events: [] };
    const agentSkillRepo = { findTopKByRelevance: vi.fn() };
    const built = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(built.deps as never);

    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
  });
});

describe("OrchestratorService.retryRun -- repo resolution fallback", () => {
  it("falls back to getDefaultRepo() when getRepoByName returns nothing", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.Todo, branchName: null }), artifacts: [], events: [] };
    const built = buildDeps(store);
    built.repoRegistry.getRepoByName.mockReturnValue(undefined);
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(built.repoRegistry.getDefaultRepo).toHaveBeenCalled();
    expect(built.gitService.setupRunWorktree).toHaveBeenCalledWith(
      "/repo",
      "run-1",
      "main",
      "ai/lin-1",
    );
  });
});

describe("OrchestratorService -- cleanupRunWorktree", () => {
  it("removes the worktree when the run's workingDirectory differs from the main repo path, on reaching Done", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/repo/worktrees/run-1" }),
      artifacts: [],
      events: [],
    };
    const built = buildDeps(store);
    built.gitService.resolveMainRepoPath.mockReturnValue("/repo");
    const svc = new OrchestratorService(built.deps as never);

    await svc.approveHumanReview("run-1");

    expect(built.gitService.removeWorktree).toHaveBeenCalledWith("/repo", "/repo/worktrees/run-1");
  });

  it("does not remove the worktree when the workingDirectory already equals the main repo path", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/repo" }),
      artifacts: [],
      events: [],
    };
    const built = buildDeps(store);
    built.gitService.resolveMainRepoPath.mockReturnValue("/repo");
    const svc = new OrchestratorService(built.deps as never);

    await svc.approveHumanReview("run-1");

    expect(built.gitService.removeWorktree).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService -- approveHumanReview distillation failure formatting", () => {
  it("stringifies a non-Error value thrown by the distillation agent", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const built = buildDeps(store);
    built.distillationAgent.run.mockRejectedValue("a plain string failure");
    const svc = new OrchestratorService(built.deps as never);

    await svc.approveHumanReview("run-1");

    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "a plain string failure" }),
      expect.stringContaining("Distillation agent failed"),
    );
  });
});

describe("OrchestratorService.buildTaskBundle -- default branch resolution", () => {
  it("uses the remote default branch and warns when it differs from the configured value", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.Todo, branchName: "ai/run-1" }), artifacts: [], events: [] };
    const built = buildDeps(store);
    built.githubClient.getDefaultBranch.mockResolvedValue("develop");
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ config: "main", remote: "develop" }),
      expect.stringContaining("Config defaultBranch differs from GitHub"),
    );
    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ repo: expect.objectContaining({ defaultBranch: "develop" }) }),
      "run-1",
      expect.anything(),
    );
  });

  it("falls back to the configured default branch and warns (stringifying a non-Error) when GitHub lookup throws", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.Todo, branchName: "ai/run-1" }), artifacts: [], events: [] };
    const built = buildDeps(store);
    built.githubClient.getDefaultBranch.mockRejectedValue("github unavailable");
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "github unavailable" }),
      expect.stringContaining("Failed to resolve default branch"),
    );
    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ repo: expect.objectContaining({ defaultBranch: "main" }) }),
      "run-1",
      expect.anything(),
    );
  });

  it("falls back and warns (stringifying a non-Error) when getRelatedContext throws", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.Todo, branchName: "ai/run-1" }), artifacts: [], events: [] };
    const built = buildDeps(store);
    built.linearClient.getRelatedContext.mockRejectedValue("linear unavailable");
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "linear unavailable" }),
      expect.stringContaining("Failed to fetch related Linear context"),
    );
  });
});

describe("OrchestratorService.rejectPlan -- full iterate context and blocking re-plan", () => {
  it("injects previousPlan, humanAnswers, researchedAnswers and planReviewFindings from loadReplanContext in iterate mode", async () => {
    const existingPlan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: existingPlan }),
        asArtifact({
          type: "HumanAnswers",
          version: 1,
          payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] },
        }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: {
            summary: "done",
            answers: [{ questionId: "q1", question: "q?", answer: "a", confidence: "high" }],
            completedAt: new Date().toISOString(),
          },
        }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: { summary: "needs work", findings: [] },
        }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await svc.rejectPlan("run-1", "Use OAuth2", "api", "iterate");

    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        previousPlan: expect.objectContaining({ planVersion: 1 }),
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q1", confidence: "high" })],
        planReviewFindings: { summary: "needs work", findings: [] },
      }),
    );
  });

  it("pauses for human clarification when the re-plan after rejection still has blocking open questions", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        // Pre-existing ResearchedAnswers short-circuits maybeResearchAndReplan's
        // answer-research pass (not under test here).
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: { summary: "n/a", answers: [], completedAt: new Date().toISOString() },
        }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    built.plannerAgent.run.mockImplementation(() => {
      const plan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      });
      store.artifacts.push(asArtifact({ type: "Plan", version: 2, payloadJson: plan }));
      return Promise.resolve(plan);
    });
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.rejectPlan("run-1", "Use OAuth2", "api", "iterate");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(built.planReviewerAgent.run).not.toHaveBeenCalled();
  });

  it("does not load replan context in 'fresh' mode", async () => {
    const existingPlan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: existingPlan }),
        asArtifact({
          type: "HumanAnswers",
          version: 1,
          payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] },
        }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await svc.rejectPlan("run-1", "Use OAuth2", "api", "fresh");

    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({ previousPlan: expect.anything(), humanAnswers: expect.anything() }),
    );
  });
});

describe("OrchestratorService.answerQuestions -- additional branches", () => {
  it("throws when no Plan artifact exists for the run", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "x" }]),
    ).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("throws when no TaskBundle artifact exists after clarification is provided", async () => {
    const plan = makePlan({
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
    });
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "staging" }]),
    ).rejects.toThrow("No TaskBundle artifact found for run run-1");
  });

  it("carries forward prior ResearchedAnswers into the re-plan", async () => {
    const plan = makePlan({
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
    });
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({
          type: "TaskBundle",
          version: 1,
          payloadJson: {
            issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
            repo: {
              name: "test-repo",
              defaultBranch: "main",
              workingBranch: "ai/run-1",
              repoPath: "/repo",
              allowedPaths: [],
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
          },
        }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: {
            summary: "done",
            answers: [{ questionId: "q1", question: "q?", answer: "a", confidence: "medium" }],
            completedAt: new Date().toISOString(),
          },
        }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    built.plannerAgent.run.mockImplementation((_bundle, _runId, opts) => {
      const plan2 = makePlan({ planVersion: (opts?.planVersionOverride as number) ?? 2 });
      store.artifacts.push(asArtifact({ type: "Plan", version: plan2.planVersion, payloadJson: plan2 }));
      return Promise.resolve(plan2);
    });
    const svc = new OrchestratorService(built.deps as never);

    await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "staging" }]);

    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        researchedAnswers: [expect.objectContaining({ questionId: "q1", confidence: "medium" })],
      }),
    );
  });

  it("loops back to HumanClarificationNeeded (not yet exhausted) when blockers remain below the max iteration count", async () => {
    const plan = makePlan({
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
    });
    const taskBundlePayload = {
      issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
      repo: {
        name: "test-repo",
        defaultBranch: "main",
        workingBranch: "ai/run-1",
        repoPath: "/repo",
        allowedPaths: [],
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
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({ type: "TaskBundle", version: 1, payloadJson: taskBundlePayload }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: { summary: "n/a", answers: [], completedAt: new Date().toISOString() },
        }),
      ],
      // Only one prior clarification round -- below MAX_CLARIFICATION_ITERATIONS (3)
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          createdAt: new Date(),
        },
      ],
    };
    const built = buildDeps(store);
    built.plannerAgent.run.mockImplementation((_bundle, _runId, opts) => {
      const plan2 = makePlan({
        planVersion: (opts?.planVersionOverride as number) ?? 2,
        openQuestions: [{ id: "q1", question: "Still which env?", requiredForExecution: true }],
      });
      store.artifacts.push(asArtifact({ type: "Plan", version: plan2.planVersion, payloadJson: plan2 }));
      return Promise.resolve(plan2);
    });
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "staging" }]);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(built.planReviewerAgent.run).not.toHaveBeenCalled();

    const clarificationEvent = built.eventRepo.create.mock.calls
      .map((c: unknown[]) => c[0] as { eventType: string; payloadJson: Record<string, unknown> })
      .find((e) => e.eventType === RunEvent.NEEDS_HUMAN_CLARIFICATION && "iteration" in e.payloadJson);
    expect(clarificationEvent).toBeDefined();
    expect(clarificationEvent?.payloadJson.iteration).toBe(2);
  });
});

describe("OrchestratorService -- maybeResearchAndReplan with prior HumanAnswers", () => {
  it("forwards existing HumanAnswers into both the researcher and the re-plan", async () => {
    const plan = makePlan({
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: false }],
    });
    const store: TestStore = {
      run: makeRun({ state: RunState.Todo, branchName: "ai/run-1", planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({
          type: "HumanAnswers",
          version: 1,
          payloadJson: { answers: [{ questionId: "q1", answer: "staging" }] },
        }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    built.plannerAgent.run.mockImplementation((_bundle, _runId, opts) => {
      // First call (no override) returns the plan with the open question;
      // the post-research re-plan call (planVersionOverride set) resolves it.
      const returnedPlan = opts?.planVersionOverride
        ? makePlan({ planVersion: opts.planVersionOverride as number })
        : plan;
      store.artifacts.push(
        asArtifact({ type: "Plan", version: returnedPlan.planVersion, payloadJson: returnedPlan }),
      );
      return Promise.resolve(returnedPlan);
    });
    built.answerResearcherAgent.run.mockResolvedValue({
      summary: "done",
      answers: [{ questionId: "q1", question: "Which env?", answer: "staging", confidence: "high" }],
      completedAt: new Date().toISOString(),
    });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(built.answerResearcherAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { humanAnswers: [{ questionId: "q1", answer: "staging" }] },
    );
    // The re-plan after research should also carry the human answers forward.
    const replanCall = built.plannerAgent.run.mock.calls.find(
      (c: unknown[]) => (c[2] as { previousPlan?: unknown })?.previousPlan,
    );
    expect(replanCall?.[2]).toMatchObject({
      humanAnswers: [{ questionId: "q1", answer: "staging" }],
    });
  });
});

describe("OrchestratorService comment formatters -- edge cases", () => {
  it("formatPlanComment: includes open questions (with/without blocking markers), risks, and a status note", async () => {
    const plan = makePlan({
      openQuestions: [
        { id: "q1", question: "Blocking one?", requiredForExecution: true },
        { id: "q2", question: "Non-blocking one?", requiredForExecution: false },
      ],
      risks: ["Might break prod"],
    });
    const store: TestStore = {
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await svc.runPlanReview("run-1");

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("AI Plan"),
    )?.[1] as string;
    expect(comment).toContain("Blocking one?");
    expect(comment).toContain("*blocks execution*");
    expect(comment).toContain("Non-blocking one?");
    expect(comment).toContain("Might break prod");
    expect(comment).toContain("AI plan review: approved");
  });

  it("formatExecutionReportComment: collapses a long file list into <details>, lists notes, and renders a skipped check", async () => {
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    const report = makeExecutionReport({
      filesChanged: manyFiles,
      notes: ["Deferred the perf optimization"],
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "skip", details: "not configured" },
        tests: { status: "fail", details: "flaky" },
      },
    });
    const store: TestStore = {
      run: makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    built.executorAgent.run.mockResolvedValue({ report, prNumber: 42 });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

    await svc.runExecution("run-1");

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(comment).toContain("<details>");
    expect(comment).toContain("Files changed (9)");
    expect(comment).toContain("### Notes");
    expect(comment).toContain("Deferred the perf optimization");
    expect(comment).toContain(":heavy_minus_sign:");
    expect(comment).toContain(":x:");
  });

  it("formatExecutionReportComment: omits the files and notes sections when both are empty", async () => {
    const report = makeExecutionReport({ filesChanged: [], notes: [] });
    const store: TestStore = {
      run: makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    built.executorAgent.run.mockResolvedValue({ report, prNumber: 42 });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

    await svc.runExecution("run-1");

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(comment).not.toContain("### Files changed");
    expect(comment).not.toContain("### Notes");
  });

  it("formatPlanReviewComment: renders affectedStepId when present and omits it when absent", async () => {
    const plan = makePlan();
    const store: TestStore = {
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const built = buildDeps(store);
    built.planReviewerAgent.run.mockResolvedValue(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [
          {
            id: "f1",
            severity: "important",
            type: "gap",
            affectedStepId: "s1",
            title: "Missing validation",
            details: "No input validation",
          },
          {
            id: "f2",
            severity: "nit",
            type: "style",
            title: "Naming nit",
            details: "Consider renaming",
          },
        ],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);

    await svc.runPlanReview("run-1");

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Changes Requested"),
    )?.[1] as string;
    expect(comment).toContain("(step s1)");
    expect(comment).toContain("Naming nit");
    expect(comment).not.toContain("Naming nit (step");
  });

  it("formatCodeReviewComment: renders lineHint when present and omits it when absent", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AIReview }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    built.reviewerAgent.run.mockImplementation(() => {
      const review = makeReview({
        overallVerdict: "changes_requested",
        findings: [
          {
            id: "f1",
            severity: "important",
            type: "bug",
            file: "src/foo.ts",
            lineHint: 42,
            title: "Off by one",
            details: "Loop bound wrong",
          },
          {
            id: "f2",
            severity: "nit",
            type: "style",
            file: "src/bar.ts",
            title: "Style nit",
            details: "Prefer const",
          },
        ],
      });
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return Promise.resolve(review);
    });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runRemediation").mockResolvedValue(store.run);

    await svc.runReview("run-1");

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("AI Code Review"),
    )?.[1] as string;
    expect(comment).toContain("src/foo.ts:42");
    expect(comment).toContain("src/bar.ts)");
    expect(comment).not.toContain("src/bar.ts:");
  });
});

describe("OrchestratorService.retrieveSkillsForPlanning", () => {
  it("does not query the skill repo when none is configured", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.Todo, branchName: "ai/run-1" }), artifacts: [], events: [] };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ priorSkills: [] }),
    );
  });

  it("records a SKILL_INJECTION event and forwards the skills when the repo returns matches", async () => {
    const store: TestStore = {
      run: makeRun({
        state: RunState.Todo,
        branchName: "ai/run-1",
        linearIssueTitle: "Fix login bug",
        linearIssueDescription: "Users cannot log in with OAuth2",
      }),
      artifacts: [],
      events: [],
    };
    const skill = makeSkill();
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([skill]),
    };
    const built = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.stringContaining("Fix login bug"),
      expect.any(Number),
    );
    const injectionEvent = built.eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(injectionEvent).toBeDefined();
    expect(
      (injectionEvent![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds,
    ).toEqual(["skill-1"]);
    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ priorSkills: [skill] }),
    );
  });

  it("does not record a SKILL_INJECTION event when no skills match", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.Todo, branchName: "ai/run-1" }), artifacts: [], events: [] };
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue([]) };
    const built = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(store.run);

    await svc.retryRun("run-1");

    const injectionEvent = built.eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(injectionEvent).toBeUndefined();
  });
});

describe("OrchestratorService.updateSkillMetrics", () => {
  it("is a no-op when no agentSkillRepo is configured, even on a Done transition", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.approveHumanReview("run-1")).resolves.toMatchObject({ state: RunState.Done });
  });

  it("is a no-op when there are no SKILL_INJECTION events, even with an agentSkillRepo configured", async () => {
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const built = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(built.deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("increments success once per deduplicated skill id across multiple SKILL_INJECTION events, and archives low-utility skills", async () => {
    const updatedSkill = makeSkill({ id: "skill-1" });
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockResolvedValue(updatedSkill),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1", "skill-2"] },
          createdAt: new Date(),
        },
        {
          id: "e2",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-2"] },
          createdAt: new Date(),
        },
      ],
    };
    const built = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(built.deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-2");
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
  });

  it("increments failure (not success) when the run fails", async () => {
    const updatedSkill = makeSkill({ id: "skill-1" });
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockResolvedValue(updatedSkill),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const plan = makePlan({
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
    });
    const taskBundlePayload = {
      issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
      repo: {
        name: "test-repo",
        defaultBranch: "main",
        workingBranch: "ai/run-1",
        repoPath: "/repo",
        allowedPaths: [],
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
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({ type: "TaskBundle", version: 1, payloadJson: taskBundlePayload }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: { summary: "n/a", answers: [], completedAt: new Date().toISOString() },
        }),
      ],
      events: [
        { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", createdAt: new Date() },
        { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", createdAt: new Date() },
        { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", createdAt: new Date() },
        {
          id: "e4",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1"] },
          createdAt: new Date(),
        },
        // A malformed/legacy injection event with no skillIds should be
        // tolerated (treated as contributing zero ids), not throw.
        {
          id: "e5",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: {},
          createdAt: new Date(),
        },
      ],
    };
    const built = buildDeps(store, { agentSkillRepo });
    built.plannerAgent.run.mockImplementation((_bundle, _runId, opts) => {
      const plan2 = makePlan({
        planVersion: (opts?.planVersionOverride as number) ?? 2,
        openQuestions: [{ id: "q1", question: "Still which env?", requiredForExecution: true }],
      });
      store.artifacts.push(asArtifact({ type: "Plan", version: plan2.planVersion, payloadJson: plan2 }));
      return Promise.resolve(plan2);
    });
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still unclear" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledTimes(1);
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("logs a warning and continues with the remaining skill ids when updating a skill's metric throws (Error or non-Error)", async () => {
    const updatedSkill3 = makeSkill({ id: "skill-3" });
    const agentSkillRepo = {
      incrementSuccess: vi
        .fn()
        .mockRejectedValueOnce(new Error("db unavailable"))
        .mockRejectedValueOnce("plain string failure")
        .mockResolvedValueOnce(updatedSkill3),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1", "skill-2", "skill-3"] },
          createdAt: new Date(),
        },
      ],
    };
    const built = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(built.deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(3);
    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-1", error: "db unavailable" }),
      "Failed to update skill metric",
    );
    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-2", error: "plain string failure" }),
      "Failed to update skill metric",
    );
    // Only the successfully-updated skill gets archival-checked.
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(1);
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith(updatedSkill3);
  });
});
