import { describe, it, expect, vi, afterEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Review } from "../../src/schemas/review.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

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
    state: RunState.AwaitingPlanApproval,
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

function makeTaskBundle(): TaskBundle {
  return {
    issue: { id: "LIN-1", title: "Test", description: "Test", labels: [], priority: 0 },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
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
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Reviewed",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Done.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Solid.",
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
      title: "Test",
      description: "Test",
      branchName: "ai/run-1",
      labels: [],
      priority: 0,
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn().mockResolvedValue("main") };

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
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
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
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    plannerAgent,
    planReviewerAgent,
    reviewerAgent,
    remediationAgent,
    logger,
  };
}

describe("OrchestratorService.runPlanReview -- missing plan artifact", () => {
  it("throws when there is no Plan artifact for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow(/No plan artifact found for run run-1/);
  });
});

describe("OrchestratorService.markReady -- direct call", () => {
  it("posts the completion comment and returns the run when policy checks pass", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.AIReview, prNumber: 42 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Review") return Promise.resolve(asArtifact("Review", 1, makeReview()));
      if (type === "ExecutionReport")
        return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
      return Promise.resolve(null);
    });

    const result = await svc.markReady("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
    expect(result).toBe(run);
  });

  it("propagates a PolicyViolationError when checks fail", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ prNumber: null }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });
});

describe("OrchestratorService.answerQuestions -- additional edge cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws when there is no Plan artifact", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
    ).rejects.toThrow(/No plan artifact found for run run-1/);
  });

  it("throws when there is no TaskBundle artifact (after CLARIFICATION_PROVIDED)", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan")
        return Promise.resolve(
          asArtifact(
            "Plan",
            1,
            makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }),
          ),
        );
      if (type === "TaskBundle") return Promise.resolve(null);
      return Promise.resolve(null);
    });
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Planning }));

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
    ).rejects.toThrow(/No TaskBundle artifact found for run run-1/);
  });

  it("loops back to HumanClarificationNeeded (not Failed) when blockers remain but the iteration cap has not been reached", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan")
        return Promise.resolve(
          asArtifact(
            "Plan",
            1,
            makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }),
          ),
        );
      if (type === "TaskBundle") return Promise.resolve(asArtifact("TaskBundle", 1, makeTaskBundle()));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Still unclear?", requiredForExecution: true }],
      }),
    );
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 2 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 });
    runRepo.update.mockResolvedValue({ ...planningRun });
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(clarificationRun);
    // Only 1 prior NEEDS_HUMAN_CLARIFICATION event -- below MAX_CLARIFICATION_ITERATIONS (3).
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
        source: "planner-agent",
        payloadJson: {},
        createdAt: new Date(),
      },
    ]);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still confused" }]);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const retryEventCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[], idx: number, arr: unknown[][]) =>
        (c[0] as { eventType: string }).eventType === RunEvent.NEEDS_HUMAN_CLARIFICATION &&
        idx === arr.length - 1,
    );
    expect(retryEventCall).toBeDefined();
    expect((retryEventCall![0] as { payloadJson: { iteration: number } }).payloadJson.iteration).toBe(2);
  });
});

describe("OrchestratorService.rejectPlan -- fresh mode and full iterate context", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("fresh mode skips loadReplanContext (no previousPlan/humanAnswers/researchedAnswers/planReviewFindings forwarded)", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    // Even though a previous Plan/HumanAnswers/etc. exist, fresh mode must not load them.
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan({ planVersion: 1 })));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState.mockResolvedValueOnce(makeRun({ state: RunState.Planning })).mockResolvedValueOnce(
      makeRun({ state: RunState.PlanReview, planVersion: 2 }),
    );

    await svc.rejectPlan("run-1", "feedback", "api", "fresh");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({ previousPlan: expect.anything() }),
    );
  });

  it("iterate mode with a full prior context (previousPlan, humanAnswers, researchedAnswers, planReviewFindings) and a re-plan that still has blockers", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    runRepo.findById.mockResolvedValue(run);

    const previousPlan = makePlan({ planVersion: 2 });
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "RejectionContext")
        return Promise.resolve(
          asArtifact("RejectionContext", 2, {
            planVersion: 2,
            feedback: "Prior feedback",
            source: "api",
            mode: "iterate",
          }),
        );
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 2, previousPlan));
      if (type === "HumanAnswers")
        return Promise.resolve(
          asArtifact("HumanAnswers", 1, { answers: [{ questionId: "q1", answer: "yes" }] }),
        );
      if (type === "ResearchedAnswers")
        return Promise.resolve(
          asArtifact("ResearchedAnswers", 1, {
            summary: "s",
            answers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }],
            completedAt: "2026-01-01T00:00:00Z",
          }),
        );
      if (type === "PlanReview")
        return Promise.resolve(
          asArtifact("PlanReview", 1, {
            summary: "needs more work",
            findings: [{ id: "f1", severity: "important", title: "t", details: "d" }],
          }),
        );
      return Promise.resolve(null);
    });

    const blockedPlan = makePlan({
      planVersion: 3,
      openQuestions: [{ id: "q3", question: "Still blocked?", requiredForExecution: true }],
    });
    plannerAgent.run.mockResolvedValue(blockedPlan);
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 3 }));
    const planningRun = makeRun({ state: RunState.Planning, planVersion: 3 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 3 });
    const clarificationRun = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 3 });
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(clarificationRun);

    const result = await svc.rejectPlan("run-1", "New feedback", "api", "iterate");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        previousPlan,
        humanFeedback: { planVersion: 2, feedback: "Prior feedback" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }],
        planReviewFindings: {
          summary: "needs more work",
          findings: [{ id: "f1", severity: "important", title: "t", details: "d" }],
        },
      }),
    );
    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.retrieveSkillsForPlanning (private, exercised via retryRun)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds a query from the issue title + description, injects skills, and records a SKILL_INJECTION event when skills are found", async () => {
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([
        { id: "skill-1", repoSlug: "test-repo", name: "n", description: "d", taskCategory: "c", skillMarkdown: "m", utilityScore: 0.5, lastUsedAt: new Date() },
      ]),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(
      makeRun({
        state: RunState.Todo,
        branchName: "ai/run-1",
        linearIssueTitle: "Fix the thing",
        linearIssueDescription: "A long description".repeat(20),
      }),
    );
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning }));
    runRepo.updateState
      .mockResolvedValueOnce(
        makeRun({
          state: RunState.Planning,
          linearIssueTitle: "Fix the thing",
          linearIssueDescription: "A long description".repeat(20),
        }),
      )
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.retryRun("run-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.stringContaining("Fix the thing"),
      expect.any(Number),
    );
    const skillEventCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(skillEventCall).toBeDefined();
    expect((skillEventCall![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds).toEqual([
      "skill-1",
    ]);
  });

  it("does not record a SKILL_INJECTION event when no skills are found", async () => {
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([]),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Todo, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.retryRun("run-1");

    expect(
      (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.some(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
      ),
    ).toBe(false);
  });
});

describe("OrchestratorService -- non-Error throwables in catch blocks", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("approveHumanReview stringifies a non-Error value thrown by the distillation agent", async () => {
    const distillationAgent = { run: vi.fn().mockRejectedValue("a plain string failure") };
    const { deps, runRepo, logger } = buildDeps({ distillationAgent });
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

    await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "a plain string failure" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });

  it("buildTaskBundle stringifies a non-Error value thrown by getDefaultBranch", async () => {
    const { deps, runRepo, artifactRepo, githubClient, plannerAgent, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 2, makePlan({ planVersion: 2 }))) : Promise.resolve(null),
    );
    githubClient.getDefaultBranch.mockRejectedValue("network exploded");
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.rejectPlan("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", error: "network exploded" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
  });
});

describe("OrchestratorService comment formatting -- remaining branches", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("formatPlanReviewComment omits the step reference when a finding has no affectedStepId", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanRevision").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      summary: "s",
      findings: [{ id: "f1", severity: "nit", type: "style", title: "Nit", details: "minor" }],
      overallVerdict: "changes_requested",
    });
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanRevision }));

    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("[NIT]");
    expect(comment).not.toContain("(step");
  });

  it("formatCodeReviewComment omits the line number when a finding has no lineHint", async () => {
    const { deps, runRepo, artifactRepo, linearClient, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runRemediation").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AIReview }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "ExecutionReport")
        return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "s",
      findings: [{ id: "f1", severity: "suggestion", type: "style", file: "src/a.ts", title: "T", details: "d" }],
      overallVerdict: "changes_requested",
    });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AIReview }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));

    await svc.runReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("AI Code Review"),
    )?.[1] as string;
    expect(comment).toContain("(src/a.ts)");
    expect(comment).not.toContain("src/a.ts:");
  });

  it("formatExecutionReportComment renders no file section when filesChanged is empty", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    deps.executorAgent.run.mockResolvedValue({
      report: makeExecutionReport({ filesChanged: [] }),
      prNumber: 7,
    });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(comment).not.toContain("Files changed");
    expect(comment).not.toContain("<details>");
  });
});

// NOTE: runRemediation's final `return run;` (after `await this.markReady(runId)`
// succeeds) is NOT exercised here. As orchestratorService.executionScore.test.ts
// already documents, RemediationAgent never writes a new "Review" artifact, so
// the latest Review verdict stays "changes_requested" and markReady's
// assertCanMarkReady always throws "ready_requires_approved_verdict" immediately
// after remediation in the current implementation. That return is genuinely
// unreachable via any real call path today; see the final report for details
// instead of a contrived test that fakes an artifact history the real agents
// never produce.

describe("OrchestratorService.maybeResearchAndReplan -- prior human answers forwarded to the researcher and re-plan", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("forwards existing HumanAnswers to both the answer researcher and the post-research re-plan call", async () => {
    const answerResearcherAgent = {
      run: vi.fn().mockResolvedValue({
        summary: "Resolved via research",
        answers: [{ questionId: "q1", question: "Q?", answer: "A", confidence: "high" }],
        completedAt: "2026-01-01T00:00:00Z",
      }),
    };
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps({ answerResearcherAgent });
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);

    const existingHumanAnswers = { answers: [{ questionId: "q1", answer: "yes from human" }] };
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan({ planVersion: 1 })));
      if (type === "ResearchedAnswers") return Promise.resolve(null); // loop guard: not yet run
      if (type === "HumanAnswers") return Promise.resolve(asArtifact("HumanAnswers", 1, existingHumanAnswers));
      return Promise.resolve(null);
    });

    // Initial plan (returned by rejectPlan's planner call) has an open question,
    // which triggers maybeResearchAndReplan.
    const initialPlan = makePlan({
      planVersion: 2,
      openQuestions: [{ id: "q1", question: "Q?", requiredForExecution: false }],
    });
    const postResearchPlan = makePlan({ planVersion: 3, openQuestions: [] });
    plannerAgent.run.mockResolvedValueOnce(initialPlan).mockResolvedValueOnce(postResearchPlan);

    runRepo.update
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning, planVersion: 3 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 3 }));

    await svc.rejectPlan("run-1");

    // The researcher itself should have received the prior human answer.
    expect(answerResearcherAgent.run).toHaveBeenCalledWith(
      initialPlan,
      expect.anything(),
      "run-1",
      { humanAnswers: [{ questionId: "q1", answer: "yes from human" }] },
    );

    // The post-research re-plan call (2nd plannerAgent.run call) should also carry it.
    expect(plannerAgent.run).toHaveBeenCalledTimes(2);
    expect(plannerAgent.run.mock.calls[1]?.[2]).toMatchObject({
      researchedAnswers: [{ questionId: "q1", question: "Q?", answer: "A", confidence: "high" }],
      humanAnswers: [{ questionId: "q1", answer: "yes from human" }],
    });

    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
  });
});

describe("OrchestratorService.answerQuestions -- prior researched answers preserved on re-plan", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("forwards a prior non-empty ResearchedAnswers artifact to the planner alongside the new human answers", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);

    const priorResearched = {
      summary: "s",
      answers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "medium" }],
      completedAt: "2026-01-01T00:00:00Z",
    };
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan")
        return Promise.resolve(
          asArtifact(
            "Plan",
            1,
            makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }),
          ),
        );
      if (type === "TaskBundle") return Promise.resolve(asArtifact("TaskBundle", 1, makeTaskBundle()));
      if (type === "ResearchedAnswers") return Promise.resolve(asArtifact("ResearchedAnswers", 1, priorResearched));
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "medium" }],
      }),
    );
  });
});

describe("OrchestratorService.buildTaskBundle -- non-Error getRelatedContext failure", () => {
  it("stringifies a non-Error value thrown by getRelatedContext", async () => {
    const { deps, runRepo, artifactRepo, linearClient, plannerAgent, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 2, makePlan({ planVersion: 2 }))) : Promise.resolve(null),
    );
    linearClient.getRelatedContext.mockRejectedValue("related-context service down");
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));

    await svc.rejectPlan("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "LIN-1", error: "related-context service down" }),
      "Failed to fetch related Linear context; proceeding without it",
    );
  });
});

describe("OrchestratorService.updateSkillMetrics -- remaining branches", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("defaults to an empty skill-id list when an injection event's payload has no skillIds", async () => {
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, eventRepo } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: {}, // no skillIds field at all
        createdAt: new Date(),
      },
    ]);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
  });

  it("stringifies a non-Error value thrown while updating a skill metric", async () => {
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockRejectedValue("db unavailable"),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, eventRepo, logger } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-x"] },
        createdAt: new Date(),
      },
    ]);

    await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-x", error: "db unavailable" }),
      "Failed to update skill metric",
    );
  });
});
