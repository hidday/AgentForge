import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, RunEventRecord, RejectionContextPayload } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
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
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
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

function makeTaskBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: {
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      labels: [],
      priority: 0,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/lin-1",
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

interface TestStore {
  run: Run;
  artifacts: Artifact[];
  events: RunEventRecord[];
}

function buildDeps(store: TestStore) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve({ ...store.run })),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.run = { ...store.run, state: newState };
      return Promise.resolve({ ...store.run });
    }),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve({ ...store.run });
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
      const a = asArtifact({ type: params.type, version: params.version, payloadJson: params.payloadJson });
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
    create: vi.fn().mockImplementation((params: { runId: string; eventType: string; source: string; payloadJson?: unknown }) => {
      const e: RunEventRecord = {
        id: `event-${store.events.length + 1}`,
        runId: params.runId,
        eventType: params.eventType,
        source: params.source,
        payloadJson: params.payloadJson ?? {},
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
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff"),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    }),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp"),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    }),
    getDefaultRepo: vi.fn().mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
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
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" }),
  };
  const planReviserAgent = {
    run: vi.fn().mockImplementation(async (plan: Plan) => ({
      revision: { originalPlanVersion: plan.planVersion, revisedPlanVersion: plan.planVersion + 1, reviewId: "pr-1", dispositions: [{ findingId: "f1", status: "accepted", rationale: "ok" }] },
      revisedPlan: makePlan({ planVersion: plan.planVersion + 1 }),
    })),
  };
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
    eventRepo,
    linearClient,
    githubClient,
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    gitService,
    repoRegistry,
    logger,
  };
}

/**
 * Mirrors the real PlannerAgent, which persists its own Plan artifact as a
 * side effect of running. Any test whose flow proceeds past the
 * blocking-questions check into runPlanReview (which reads the latest Plan
 * artifact) must use this instead of a plain mockResolvedValue.
 */
function mockPlannerSuccess(
  plannerAgent: ReturnType<typeof buildDeps>["plannerAgent"],
  store: TestStore,
  plan: Plan,
) {
  plannerAgent.run.mockImplementation(async () => {
    const existing = store.artifacts.filter((a) => a.type === "Plan");
    const version =
      existing.length === 0 ? plan.planVersion : Math.max(plan.planVersion, ...existing.map((a) => a.version));
    store.artifacts.push(asArtifact({ type: "Plan", version, payloadJson: plan }));
    return plan;
  });
}

describe("OrchestratorService getters", () => {
  it("expose the injected repositories and client as-is", () => {
    const store: TestStore = { run: makeRun(), artifacts: [], events: [] };
    const { deps, runRepo, artifactRepo, eventRepo, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    expect(svc.getRunRepo()).toBe(runRepo);
    expect(svc.getArtifactRepo()).toBe(artifactRepo);
    expect(svc.getEventRepo()).toBe(eventRepo);
    expect(svc.getLinearClient()).toBe(linearClient);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });

  it("getAgentSkillRepo returns the injected repo when present", () => {
    const store: TestStore = { run: makeRun(), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const agentSkillRepo = { findTopKByRelevance: vi.fn() };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
  });
});

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without creating a new one when one already exists for the issue", async () => {
    const store: TestStore = { run: makeRun(), artifacts: [], events: [] };
    const { deps, runRepo, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const existing = makeRun({ id: "run-existing", state: RunState.Planning });
    runRepo.findActiveByIssueId.mockResolvedValue(existing);

    const result = await svc.startRun("LIN-1");

    expect(result).toBe(existing);
    expect(runRepo.create).not.toHaveBeenCalled();
    expect(linearClient.getIssue).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("sets approvedPlanVersion, transitions to Implementing, and posts a plain approval comment with no operator note", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 2, payloadJson: makePlan({ planVersion: 2 }) })],
      events: [],
    };
    const { deps, runRepo, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 2 });
    expect(result.state).toBe(RunState.Implementing);
    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("approved"),
    );
    expect(comment![1]).toBe("Plan v2 approved. Starting implementation...");
  });

  it("includes the operator note in the approval comment when provided", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, eventRepo, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await svc.approvePlan("run-1", { note: "Prefer the async client" });

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("operator note"),
    );
    expect(comment![1]).toContain("Prefer the async client");

    const approvedEvent = eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.PLAN_APPROVED,
    );
    expect((approvedEvent![0] as { payloadJson: { note?: string } }).payloadJson.note).toBe(
      "Prefer the async client",
    );
  });

  it("throws when there is no Plan artifact for the run", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.AwaitingPlanApproval }), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan, transitions to AwaitingPlanApproval, and posts plan + disposition comments", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.PlanRevision, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: { reviewId: "pr-1", summary: "needs work", findings: [], overallVerdict: "changes_requested" } satisfies PlanReview,
        }),
      ],
      events: [],
    };
    const { deps, planReviserAgent, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ planVersion: 1 }),
      expect.objectContaining({ overallVerdict: "changes_requested" }),
      expect.anything(),
      "run-1",
      undefined,
    );
    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(comment[1]).toContain("Plan Revision Dispositions");
  });

  it("passes an operator note through to the plan reviser agent", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.PlanRevision, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: { reviewId: "pr-1", summary: "needs work", findings: [], overallVerdict: "changes_requested" } satisfies PlanReview,
        }),
      ],
      events: [],
    };
    const { deps, planReviserAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision("run-1", { note: "Avoid breaking the public API" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "Avoid breaking the public API" },
    );
  });
});

describe("OrchestratorService.runPlanReview", () => {
  it("on changes_requested, posts the plan review comment and chains into runPlanRevision", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.PlanReview, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, planReviewerAgent, linearClient } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      summary: "Needs more tests",
      findings: [
        { id: "f1", severity: "important", type: "gap", affectedStepId: "s1", title: "Missing tests", details: "Add coverage" },
        { id: "f2", severity: "nit", type: "style", title: "Naming", details: "Rename variable" },
      ],
      overallVerdict: "changes_requested",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const reviewComment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Changes Requested"),
    );
    expect(reviewComment![1]).toContain("(step s1)");
    expect(reviewComment![1]).toContain("Missing tests");
  });

  it("throws when there is no Plan artifact for the run", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.PlanReview }), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runPlanning (retry planning)", () => {
  it("injects rejectionContext, previousPlan, humanAnswers, researchedAnswers, and planReviewFindings when all are present, and proceeds to review when unblocked", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Planning, planVersion: 2 }),
      artifacts: [
        asArtifact({
          type: "RejectionContext",
          version: 2,
          payloadJson: { planVersion: 2, feedback: "Use OAuth2", source: "api", mode: "iterate" } satisfies RejectionContextPayload,
        }),
        asArtifact({ type: "Plan", version: 2, payloadJson: makePlan({ planVersion: 2 }) }),
        asArtifact({
          type: "HumanAnswers",
          version: 1,
          payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] },
        }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: { summary: "r", answers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }], completedAt: "2026-01-01T00:00:00Z" },
        }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: { summary: "prior review", findings: [{ id: "f1", severity: "important", title: "t", details: "d" }] },
        }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    const { deps, plannerAgent } = built;
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 3, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 3,
        previousPlan: expect.objectContaining({ planVersion: 2 }),
        humanFeedback: { planVersion: 2, feedback: "Use OAuth2" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q2" })],
        planReviewFindings: expect.objectContaining({ summary: "prior review" }),
      }),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("omits all optional planner fields when no prior artifacts exist, and pauses for clarification when blockers remain", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Planning, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, plannerAgent, planReviewerAgent } = buildDeps(store);
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "Blocking?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({
        humanFeedback: expect.anything(),
        humanAnswers: expect.anything(),
        researchedAnswers: expect.anything(),
        planReviewFindings: expect.anything(),
      }),
    );
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(planReviewerAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.retryRun", () => {
  it("sets up a new worktree when the run has no branchName yet", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Todo, branchName: null, workingDirectory: "/repos/test-repo" }),
      artifacts: [],
      events: [],
    };
    const { deps, gitService, plannerAgent, runRepo } = buildDeps(store);
    gitService.resolveMainRepoPath.mockReturnValue("/repos/test-repo");
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 1, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.retryRun("run-1");

    expect(gitService.resolveMainRepoPath).toHaveBeenCalledWith("/repos/test-repo");
    expect(gitService.setupRunWorktree).toHaveBeenCalledWith(
      "/repos/test-repo",
      "run-1",
      "main",
      "ai/lin-1",
    );
    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ workingDirectory: "/tmp/worktree", branchName: "ai/run-1" }),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("skips setupRunWorktree when the run already has a branchName", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Todo, branchName: "ai/already-there" }),
      artifacts: [],
      events: [],
    };
    const { deps, gitService, plannerAgent } = buildDeps(store);
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 1, openQuestions: [{ id: "q1", question: "Blocking?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.rejectPlan -- additional branches", () => {
  it("pauses for clarification when the re-plan after rejection still has blocking questions", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, plannerAgent, planReviewerAgent } = buildDeps(store);
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "Still unclear?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.rejectPlan("run-1", "needs clarification");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(planReviewerAgent.run).not.toHaveBeenCalled();
  });

  it("in 'fresh' mode, does not load prior plan/answers context for the planner call", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) }),
        asArtifact({
          type: "HumanAnswers",
          version: 1,
          payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] },
        }),
      ],
      events: [],
    };
    const { deps, plannerAgent } = buildDeps(store);
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1", "start over please", "api", "fresh");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({
        previousPlan: expect.anything(),
        humanAnswers: expect.anything(),
      }),
    );
  });

  it("in 'iterate' mode with a prior PlanReview artifact, includes planReviewFindings in loadReplanContext", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) }),
        asArtifact({
          type: "PlanReview",
          version: 1,
          payloadJson: { summary: "earlier findings", findings: [{ id: "f1", severity: "nit", title: "t", details: "d" }] },
        }),
      ],
      events: [],
    };
    const { deps, plannerAgent } = buildDeps(store);
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1", "feedback", "api", "iterate");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planReviewFindings: expect.objectContaining({ summary: "earlier findings" }),
      }),
    );
  });
});

describe("OrchestratorService.buildTaskBundle (via rejectPlan)", () => {
  it("overrides the configured defaultBranch with GitHub's remote default branch when they differ", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, githubClient, plannerAgent, logger } = buildDeps(store);
    githubClient.getDefaultBranch.mockResolvedValue("develop");
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const bundle = plannerAgent.run.mock.calls[0][0] as TaskBundle;
    expect(bundle.repo.defaultBranch).toBe("develop");

    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      typeof c[1] === "string" && (c[1] as string).includes("differs from GitHub"),
    );
    expect(warnCall).toBeDefined();
  });

  it("keeps the configured defaultBranch and does not warn when it matches GitHub's remote default branch", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, githubClient, plannerAgent, logger } = buildDeps(store);
    githubClient.getDefaultBranch.mockResolvedValue("main");
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const bundle = plannerAgent.run.mock.calls[0][0] as TaskBundle;
    expect(bundle.repo.defaultBranch).toBe("main");
    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      typeof c[1] === "string" && (c[1] as string).includes("differs from GitHub"),
    );
    expect(warnCall).toBeUndefined();
  });

  it("falls back to the configured defaultBranch and logs a warning when githubClient.getDefaultBranch throws", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, githubClient, plannerAgent, logger } = buildDeps(store);
    githubClient.getDefaultBranch.mockRejectedValue(new Error("GitHub API down"));
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const bundle = plannerAgent.run.mock.calls[0][0] as TaskBundle;
    expect(bundle.repo.defaultBranch).toBe("main");
    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      typeof c[1] === "string" && (c[1] as string).includes("Failed to resolve default branch"),
    );
    expect(warnCall).toBeDefined();
  });
});
