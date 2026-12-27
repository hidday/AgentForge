import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, RunEventRecord, SkillDocument } from "../../src/domain/types.js";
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
    state: RunState.AwaitingPlanApproval,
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

function asArtifact(overrides: {
  type: string;
  version: number;
  payloadJson: unknown;
}): Artifact {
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

interface TestStore {
  runState: RunState;
  artifacts: Artifact[];
  events: RunEventRecord[];
}

function buildDeps(store: TestStore, initialRun: Run, agentSkillRepo?: Record<string, unknown>) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() =>
      Promise.resolve({ ...initialRun, state: store.runState }),
    ),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.runState = newState;
      return Promise.resolve({ ...initialRun, state: newState });
    }),
    update: vi.fn().mockImplementation((_id: string, patch: Partial<Run>) => {
      Object.assign(initialRun, patch);
      return Promise.resolve({ ...initialRun, state: store.runState });
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: {
      runId: string;
      type: string;
      version: number;
      payloadJson: unknown;
      rawText: string;
    }) => {
      const a = asArtifact({
        type: params.type,
        version: params.version,
        payloadJson: params.payloadJson,
      });
      store.artifacts.push(a);
      return Promise.resolve(a);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...store.artifacts])),
    findLatestByType: vi.fn().mockImplementation((_runId: string, type: string) => {
      const matching = store.artifacts.filter((a) => a.type === type);
      if (matching.length === 0) return Promise.resolve(null);
      const latest = matching.reduce((best, cur) => (cur.version > best.version ? cur : best));
      return Promise.resolve(latest);
    }),
  };

  const eventRepo = {
    create: vi.fn().mockImplementation((params: Omit<RunEventRecord, "id" | "createdAt">) => {
      const e: RunEventRecord = { id: `evt-${store.events.length}`, createdAt: new Date(), ...params };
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
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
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
  };

  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlan({ planVersion: 2 })) };
  const planReviewerAgent = {
    run: vi.fn().mockImplementation(async (_plan: unknown, _bundle: unknown, runId: string) => {
      const review = { reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" as const };
      await artifactRepo.create({
        runId,
        type: "PlanReview",
        version: 1,
        payloadJson: review,
        rawText: JSON.stringify(review),
      });
      return review;
    }),
  };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/main-repo"),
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
      ...(agentSkillRepo ? { agentSkillRepo } : {}),
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    plannerAgent,
    gitService,
    logger,
  };
}

describe("OrchestratorService.rejectPlan -- re-plan context and blocking questions", () => {
  it("passes previousPlan, humanAnswers, researchedAnswers and planReviewFindings into the planner in iterate mode", async () => {
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({
          type: "HumanAnswers",
          version: 1,
          payloadJson: { answers: [{ questionId: "q1", answer: "Use Postgres" }] },
        }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: {
            summary: "Researched",
            answers: [
              { questionId: "q2", question: "Cache?", answer: "Redis", confidence: "high" },
            ],
            completedAt: "2026-01-01T00:00:00Z",
          },
        }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: {
            reviewId: "pr-0",
            summary: "Needs more detail",
            findings: [
              { id: "f1", severity: "important", title: "Missing edge case", details: "..." },
            ],
            overallVerdict: "changes_requested",
          },
        }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await svc.rejectPlan("run-1", "iterate please", "api", "iterate");

    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        previousPlan: plan,
        humanAnswers: [{ questionId: "q1", answer: "Use Postgres" }],
        researchedAnswers: [
          { questionId: "q2", question: "Cache?", answer: "Redis", confidence: "high" },
        ],
        planReviewFindings: {
          summary: "Needs more detail",
          findings: [
            { id: "f1", severity: "important", title: "Missing edge case", details: "..." },
          ],
        },
      }),
    );
  });

  it("does not load prior plan context in fresh mode", async () => {
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await svc.rejectPlan("run-1", "start over", "api", "fresh");

    expect(built.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({ previousPlan: expect.anything() }),
    );
  });

  it("pauses for human clarification when the re-plan still has blocking open questions", async () => {
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which provider?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.rejectPlan("run-1", "needs more info", "api");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.NEEDS_HUMAN_CLARIFICATION);

    const log = built.logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Re-plan after rejection has blocking questions, pausing for human clarification",
    );
    expect(log).toBeDefined();
  });
});

describe("OrchestratorService -- skill metrics", () => {
  it("retrieveSkillsForPlanning injects a SKILL_INJECTION event when relevant skills are found, and updateSkillMetrics rewards them on a successful run", async () => {
    const skill: SkillDocument = {
      id: "skill-1",
      repoSlug: "test-repo",
      name: "OAuth integration",
      description: "How to wire up OAuth2",
      taskCategory: "auth",
      skillMarkdown: "Use the shared OAuth client.",
      utilityScore: 0.9,
      lastUsedAt: new Date(),
    };
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({
      state: RunState.AwaitingPlanApproval,
      planVersion: 1,
      linearIssueTitle: "Add OAuth support",
    });
    const incrementSuccess = vi.fn().mockResolvedValue({ id: "skill-1" });
    const archiveIfLowUtility = vi.fn().mockResolvedValue(undefined);
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([skill]),
      incrementSuccess,
      incrementFailure: vi.fn(),
      archiveIfLowUtility,
    };
    const built = buildDeps(store, initialRun, agentSkillRepo);
    const svc = new OrchestratorService(built.deps as never);

    await svc.rejectPlan("run-1", "feedback", "api");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalled();
    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain("SKILL_INJECTION");

    // Reaching Done (via the public approveHumanReview path) triggers
    // updateSkillMetrics(success=true), which should reward (not penalize)
    // the previously-injected skill.
    store.runState = RunState.ReadyForHumanReview;

    await svc.approveHumanReview("run-1");

    expect(incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(archiveIfLowUtility).toHaveBeenCalledWith({ id: "skill-1" });
  });
});

describe("OrchestratorService -- worktree cleanup on terminal transitions", () => {
  it("removes the git worktree when the run's working directory differs from the main repo path", async () => {
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.ReadyForHumanReview,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({
      state: RunState.ReadyForHumanReview,
      workingDirectory: "/tmp/worktree-for-run-1",
    });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    void plan;

    await svc.approveHumanReview("run-1");

    expect(built.gitService.removeWorktree).toHaveBeenCalledWith(
      "/tmp/main-repo",
      "/tmp/worktree-for-run-1",
    );
    const cleanupLog = built.logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Cleaning up run worktree",
    );
    expect(cleanupLog).toBeDefined();
  });
});
