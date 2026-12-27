import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, RunEventRecord } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";
import type { PlanRevision } from "../../src/schemas/planRevision.js";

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

function makePlanReview(overrides: Partial<PlanReview> = {}): PlanReview {
  return {
    reviewId: "plan-rev-001",
    summary: "Looks fine",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makePlanRevision(overrides: Partial<PlanRevision> = {}): PlanRevision {
  return {
    originalPlanVersion: 1,
    revisedPlanVersion: 2,
    reviewId: "plan-rev-001",
    dispositions: [
      { findingId: "f1", status: "accepted", rationale: "Good catch" },
    ],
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

function buildDeps(store: TestStore, initialRun: Run) {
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
    getPRDiff: vi.fn().mockResolvedValue("diff content"),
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

  // The real PlannerAgent persists its own "Plan" artifact as a side effect
  // of run(). Mirror that here so code paths that re-fetch the latest Plan
  // artifact (e.g. runPlanReview) see it.
  let nextPlan = makePlan();
  const plannerAgent = {
    run: vi.fn().mockImplementation(async (_bundle: unknown, runId: string) => {
      const plan = nextPlan;
      await artifactRepo.create({
        runId,
        type: "Plan",
        version: plan.planVersion,
        payloadJson: plan,
        rawText: JSON.stringify(plan),
      });
      return plan;
    }),
  };

  // The real PlanReviewerAgent persists its own "PlanReview" artifact as a
  // side effect of run(). Mirror that here so code paths that re-fetch the
  // latest PlanReview artifact (e.g. runPlanRevision) see it.
  let nextPlanReview = makePlanReview();
  const planReviewerAgent = {
    run: vi.fn().mockImplementation(async (_plan: unknown, _bundle: unknown, runId: string) => {
      const planReview = nextPlanReview;
      await artifactRepo.create({
        runId,
        type: "PlanReview",
        version: 1,
        payloadJson: planReview,
        rawText: JSON.stringify(planReview),
      });
      return planReview;
    }),
  };

  const planReviserAgent = {
    run: vi.fn().mockResolvedValue({
      revision: makePlanRevision(),
      revisedPlan: makePlan({ planVersion: 2 }),
    }),
  };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const distillationAgent: { run?: ReturnType<typeof vi.fn> } = {};

  const gitService = {
    setupRunWorktree: vi.fn().mockResolvedValue({
      worktreePath: "/tmp/worktree2",
      branchName: "ai/run-test1234",
    }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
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
      logger,
      dashboardEmitter,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    planReviewerAgent,
    planReviserAgent,
    distillationAgent,
    gitService,
    logger,
    setNextPlanReview: (r: PlanReview) => {
      nextPlanReview = r;
    },
    setNextPlan: (p: Plan) => {
      nextPlan = p;
    },
  };
}

describe("OrchestratorService.startRun -- early return", () => {
  it("returns the existing active run without creating a new one or invoking the planner", async () => {
    const existingRun = makeRun({ id: "existing-run", state: RunState.Planning });
    const store: TestStore = { runState: RunState.Planning, artifacts: [], events: [] };
    const built = buildDeps(store, existingRun);
    built.runRepo.findActiveByIssueId.mockResolvedValue(existingRun);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result).toBe(existingRun);
    expect(built.runRepo.create).not.toHaveBeenCalled();
    expect(built.deps.plannerAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runPlanReview", () => {
  it("transitions to PlanRevision and delegates to runPlanRevision when the plan reviewer requests changes", async () => {
    const plan = makePlan();
    const store: TestStore = {
      runState: RunState.PlanReview,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.PlanReview });
    const built = buildDeps(store, initialRun);
    built.setNextPlanReview(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [
          { id: "f1", severity: "important", type: "scope", title: "Missing tests", details: "Add tests" },
        ],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_CHANGES_REQUESTED);
    expect(eventTypes).toContain(RunEvent.PLAN_REVISED);

    const planReviewComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("AI Plan Review"),
    );
    expect(planReviewComment).toBeDefined();
    expect(planReviewComment![1]).toContain("Changes Requested");
    expect(planReviewComment![1]).toContain("Missing tests");
  });

  it("throws when no Plan artifact exists for the run", async () => {
    const store: TestStore = { runState: RunState.PlanReview, artifacts: [], events: [] };
    const initialRun = makeRun({ state: RunState.PlanReview });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan, records PLAN_REVISED, and posts a combined plan + disposition comment", async () => {
    const plan = makePlan();
    const planReview = makePlanReview({ overallVerdict: "changes_requested" });
    const store: TestStore = {
      runState: RunState.PlanRevision,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({ type: "PlanReview", version: 1, payloadJson: planReview }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.PlanRevision });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runPlanRevision("run-1", { note: "please simplify" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(built.planReviserAgent.run).toHaveBeenCalledWith(
      plan,
      planReview,
      expect.anything(),
      "run-1",
      { operatorNote: "please simplify" },
    );

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Plan Revision Dispositions"),
    );
    expect(comment).toBeDefined();
    expect(comment![1]).toContain("Revised after AI review");
    expect(comment![1]).toContain("Good catch");
  });

  it("passes undefined options to the plan reviser when no note is given", async () => {
    const plan = makePlan();
    const planReview = makePlanReview({ overallVerdict: "changes_requested" });
    const store: TestStore = {
      runState: RunState.PlanRevision,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({ type: "PlanReview", version: 1, payloadJson: planReview }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.PlanRevision });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await svc.runPlanRevision("run-1");

    expect(built.planReviserAgent.run).toHaveBeenCalledWith(
      plan,
      planReview,
      expect.anything(),
      "run-1",
      undefined,
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("sets approvedPlanVersion, transitions to Implementing, and posts an approval comment", async () => {
    const plan = makePlan({ planVersion: 3 });
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 3, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 3 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.approvePlan("run-1");

    expect(result.state).toBe(RunState.Implementing);
    expect(initialRun.approvedPlanVersion).toBe(3);

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("approved"),
    );
    expect(comment).toBeDefined();
    expect(comment![1]).toBe("Plan v3 approved. Starting implementation...");
  });

  it("includes the operator note in the approval comment and log when provided", async () => {
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await svc.approvePlan("run-1", { note: "Go ahead" });

    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("operator note"),
    );
    expect(comment).toBeDefined();
    expect(comment![1]).toContain("Go ahead");

    const approvedLog = built.logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Plan approved",
    );
    expect((approvedLog?.[0] as Record<string, unknown>).hasOperatorNote).toBe(true);
  });

  it("throws when no Plan artifact exists for the run", async () => {
    const store: TestStore = { runState: RunState.AwaitingPlanApproval, artifacts: [], events: [] };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runManualReReview", () => {
  it("returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const plan = makePlan();
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    built.setNextPlanReview(makePlanReview({ overallVerdict: "approved" }));
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runManualReReview("run-1", { note: "double check scope" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(built.planReviewerAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      { operatorNote: "double check scope" },
    );

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.RE_REVIEW_REQUESTED);
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_APPROVED);
  });

  it("still returns to AwaitingPlanApproval when the reviewer requests changes (does not auto-chain to revision)", async () => {
    const plan = makePlan();
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    built.setNextPlanReview(
      makePlanReview({ overallVerdict: "changes_requested" }),
    );
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(built.planReviewerAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      undefined,
    );
  });

  it("throws when no Plan artifact exists for the run", async () => {
    const store: TestStore = { runState: RunState.AwaitingPlanApproval, artifacts: [], events: [] };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("logs approval without revising when the reviewer approves", async () => {
    const plan = makePlan();
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    built.setNextPlanReview(makePlanReview({ overallVerdict: "approved" }));
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runManualPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(built.planReviserAgent.run).not.toHaveBeenCalled();

    const approvedLog = built.logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Manual plan revision: reviewer approved, no revision needed",
    );
    expect(approvedLog).toBeDefined();
  });

  it("chains into runPlanRevision when the reviewer requests changes", async () => {
    const plan = makePlan();
    const store: TestStore = {
      runState: RunState.AwaitingPlanApproval,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: plan })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    built.setNextPlanReview(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [
          { id: "f1", severity: "important", type: "scope", title: "Needs more detail", details: "..." },
        ],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(built.planReviserAgent.run).toHaveBeenCalledWith(
      plan,
      expect.objectContaining({ overallVerdict: "changes_requested" }),
      expect.anything(),
      "run-1",
      { operatorNote: "tighten scope" },
    );

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_CHANGES_REQUESTED);
    expect(eventTypes).toContain(RunEvent.PLAN_REVISED);
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("transitions to Done and posts the completion comment when there is no distillation agent", async () => {
    const store: TestStore = {
      runState: RunState.ReadyForHumanReview,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.ReadyForHumanReview });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    const comment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Done"),
    );
    expect(comment).toBeDefined();
  });

  it("runs the distillation agent (best-effort) before completing when one is configured", async () => {
    const store: TestStore = {
      runState: RunState.ReadyForHumanReview,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.ReadyForHumanReview });
    const built = buildDeps(store, initialRun);
    built.distillationAgent.run = vi.fn().mockResolvedValue(undefined);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(built.distillationAgent.run).toHaveBeenCalledWith("run-1", expect.anything());
    expect(result.state).toBe(RunState.Done);
  });

  it("swallows distillation agent errors and still completes the run", async () => {
    const store: TestStore = {
      runState: RunState.ReadyForHumanReview,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.ReadyForHumanReview });
    const built = buildDeps(store, initialRun);
    built.distillationAgent.run = vi.fn().mockRejectedValue(new Error("distillation boom"));
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distillation boom" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });
});

describe("OrchestratorService.runPlanning", () => {
  it("re-plans from scratch and proceeds to an approved plan review when there are no blocking questions", async () => {
    const store: TestStore = {
      runState: RunState.Planning,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.setNextPlan(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runPlanning("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(built.deps.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ planVersionOverride: 2 }),
    );

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.PLAN_CREATED);
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_APPROVED);
  });

  it("pauses for human clarification when the re-plan has blocking open questions", async () => {
    const store: TestStore = {
      runState: RunState.Planning,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.setNextPlan(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which DB?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runPlanning("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(built.planReviewerAgent.run).not.toHaveBeenCalled();
  });

  it("forwards prior human feedback, human answers, researched answers and plan review findings to the planner", async () => {
    const plan = makePlan({ planVersion: 1 });
    const store: TestStore = {
      runState: RunState.Planning,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: plan }),
        asArtifact({
          type: "RejectionContext",
          version: 1,
          payloadJson: { planVersion: 1, feedback: "Simplify the API", source: "api" },
        }),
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
            answers: [{ questionId: "q2", question: "Cache?", answer: "Redis", confidence: "high" }],
            completedAt: "2026-01-01T00:00:00Z",
          },
        }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: {
            reviewId: "pr-0",
            summary: "Needs more detail",
            findings: [{ id: "f1", severity: "important", title: "Edge case", details: "..." }],
            overallVerdict: "changes_requested",
          },
        }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Planning, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.setNextPlan(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(built.deps as never);

    await svc.runPlanning("run-1");

    expect(built.deps.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        previousPlan: plan,
        humanFeedback: { planVersion: 1, feedback: "Simplify the API" },
        humanAnswers: [{ questionId: "q1", answer: "Use Postgres" }],
        researchedAnswers: [
          { questionId: "q2", question: "Cache?", answer: "Redis", confidence: "high" },
        ],
        planReviewFindings: {
          summary: "Needs more detail",
          findings: [{ id: "f1", severity: "important", title: "Edge case", details: "..." }],
        },
      }),
    );
  });
});

describe("OrchestratorService.retryRun", () => {
  it("sets up a new worktree when the run has no branch yet, then plans and proceeds to an approved plan review", async () => {
    const store: TestStore = {
      runState: RunState.Todo,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Todo, branchName: null, planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.setNextPlan(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.retryRun("run-1");

    expect(built.gitService.setupRunWorktree).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.RUN_REQUESTED);
    expect(eventTypes).toContain(RunEvent.PLAN_CREATED);
  });

  it("skips worktree setup when the run already has a branch", async () => {
    const store: TestStore = {
      runState: RunState.Todo,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Todo, branchName: "ai/lin-1", planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.setNextPlan(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(built.deps as never);

    await svc.retryRun("run-1");

    expect(built.gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("pauses for human clarification when the re-plan has blocking open questions", async () => {
    const store: TestStore = {
      runState: RunState.Todo,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Todo, branchName: "ai/lin-1", planVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.setNextPlan(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which DB?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.retryRun("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService -- missing-plan-artifact guards", () => {
  it("runManualPlanRevision throws when no Plan artifact exists for the run", async () => {
    const store: TestStore = { runState: RunState.AwaitingPlanApproval, artifacts: [], events: [] };
    const initialRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(/No plan artifact found/);
  });
});
