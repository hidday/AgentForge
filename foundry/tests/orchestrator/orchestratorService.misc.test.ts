import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, RunEventRecord } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";
import type { Remediation } from "../../src/schemas/remediation.js";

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
    approvedPlanVersion: 1,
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

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "good",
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

function buildDeps(store: TestStore, extra: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn().mockImplementation((id: string) =>
      Promise.resolve(id === store.run.id ? { ...store.run } : null),
    ),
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
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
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
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" }),
  };
  const planReviserAgent = {
    run: vi.fn().mockImplementation(async (plan: Plan) => ({
      revision: { originalPlanVersion: plan.planVersion, revisedPlanVersion: plan.planVersion + 1, reviewId: "pr-1", dispositions: [] },
      revisedPlan: makePlan({ planVersion: plan.planVersion + 1 }),
    })),
  };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const answerResearcherAgent = { run: vi.fn() };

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
      answerResearcherAgent,
      logger,
      dashboardEmitter,
      ...extra,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    repoRegistry,
    plannerAgent,
    planReviewerAgent,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    answerResearcherAgent,
    gitService,
    logger,
  };
}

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

describe("OrchestratorService.requireRun", () => {
  it("throws 'Run not found' when the run does not exist, for any public method that uses it", async () => {
    const store: TestStore = { run: makeRun(), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("does-not-exist")).rejects.toThrow("Run not found: does-not-exist");
  });
});

describe("OrchestratorService.buildTaskBundle -- error-message branches", () => {
  it("stringifies a non-Error rejection from githubClient.getDefaultBranch", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, githubClient, plannerAgent, logger } = buildDeps(store);
    githubClient.getDefaultBranch.mockRejectedValue("network blip");
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      typeof c[1] === "string" && (c[1] as string).includes("Failed to resolve default branch"),
    );
    expect((warnCall![0] as { error: string }).error).toBe("network blip");
  });

  it("stringifies a non-Error rejection from linearClient.getRelatedContext", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, linearClient, plannerAgent, logger } = buildDeps(store);
    linearClient.getRelatedContext.mockRejectedValue("rate limited");
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      typeof c[1] === "string" && (c[1] as string).includes("Failed to fetch related Linear context"),
    );
    expect((warnCall![0] as { error: string }).error).toBe("rate limited");
  });
});

describe("OrchestratorService.runPlanning -- no prior Plan artifact", () => {
  it("omits previousPlan from the planner call when no Plan artifact exists yet", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Planning, planVersion: 1 }),
      artifacts: [],
      events: [],
    };
    const { deps, plannerAgent } = buildDeps(store);
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({ previousPlan: expect.anything() }),
    );
  });
});

describe("OrchestratorService.retryRun -- repo lookup fallback", () => {
  it("falls back to repoRegistry.getDefaultRepo when getRepoByName returns null", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Todo, branchName: null }),
      artifacts: [],
      events: [],
    };
    const { deps, repoRegistry, plannerAgent } = buildDeps(store);
    repoRegistry.getRepoByName.mockReturnValue(null);
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.retryRun("run-1");

    expect(repoRegistry.getDefaultRepo).toHaveBeenCalled();
  });
});

describe("OrchestratorService.rejectPlan -- iterate mode with humanAnswers and researchedAnswers present", () => {
  it("injects both humanAnswers and researchedAnswers from loadReplanContext", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) }),
        asArtifact({ type: "HumanAnswers", version: 1, payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] } }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: { summary: "r", answers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }], completedAt: "2026-01-01T00:00:00Z" },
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
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q2" })],
      }),
    );
  });
});

describe("OrchestratorService.answerQuestions -- additional not-found and loop-back branches", () => {
  it("throws when there is no Plan artifact for the run", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.HumanClarificationNeeded }), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", [])).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("throws when there is no TaskBundle artifact for the run (after answers are validated)", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }) }),
      ],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
    ).rejects.toThrow("No TaskBundle artifact found for run run-1");
  });

  it("loops back to HumanClarificationNeeded (not Failed) when blockers remain but the iteration cap has not been reached, reusing prior researched answers", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }) }),
        asArtifact({ type: "TaskBundle", version: 1, payloadJson: {
          issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
          repo: { name: "test-repo", defaultBranch: "main", workingBranch: "ai/lin-1", repoPath: "/tmp", allowedPaths: [], protectedPaths: [] },
          constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
          definitionOfDone: [],
        } }),
        asArtifact({
          type: "ResearchedAnswers",
          version: 1,
          payloadJson: { summary: "r", answers: [{ questionId: "q2", question: "Q2?", answer: "A2", confidence: "high" }], completedAt: "2026-01-01T00:00:00Z" },
        }),
        // One prior clarification event -- below MAX_CLARIFICATION_ITERATIONS (3).
        asArtifact({ type: "__unused__", version: 0, payloadJson: {} }),
      ].filter((a) => a.type !== "__unused__"),
      events: [
        { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      ],
    };
    const { deps, plannerAgent } = buildDeps(store);
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "Still unclear?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still vague" }]);

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ researchedAnswers: [expect.objectContaining({ questionId: "q2" })] }),
    );
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const loopEvent = store.events.find(
      (e) => e.eventType === RunEvent.NEEDS_HUMAN_CLARIFICATION && (e.payloadJson as { iteration?: number }).iteration === 2,
    );
    expect(loopEvent).toBeDefined();
  });
});

describe("OrchestratorService.maybeResearchAndReplan -- prior HumanAnswers present", () => {
  it("forwards prior human answers into both the researcher and the re-plan call", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }) }),
        asArtifact({ type: "TaskBundle", version: 1, payloadJson: {
          issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
          repo: { name: "test-repo", defaultBranch: "main", workingBranch: "ai/lin-1", repoPath: "/tmp", allowedPaths: [], protectedPaths: [] },
          constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
          definitionOfDone: [],
        } }),
      ],
      events: [],
    };
    const { deps, plannerAgent, answerResearcherAgent } = buildDeps(store);
    // The HumanAnswers artifact that answerQuestions itself persists (before
    // maybeResearchAndReplan runs) is what the researcher should see.
    plannerAgent.run.mockResolvedValueOnce(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "Still open", requiredForExecution: false }] }),
    );
    answerResearcherAgent.run.mockResolvedValue({
      summary: "resolved",
      answers: [{ questionId: "q1", question: "Still open", answer: "Yes", confidence: "high", sources: [] }],
      completedAt: "2026-01-01T00:00:00Z",
    });
    plannerAgent.run.mockResolvedValueOnce(makePlan({ planVersion: 3, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "my answer" }]);

    expect(answerResearcherAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      expect.objectContaining({ humanAnswers: [{ questionId: "q1", answer: "my answer" }] }),
    );
    // The re-plan after research also receives the human answers.
    expect(plannerAgent.run).toHaveBeenLastCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ humanAnswers: [{ questionId: "q1", answer: "my answer" }] }),
    );
  });
});

describe("OrchestratorService.runManualPlanRevision -- changes_requested without an operator note", () => {
  it("calls runPlanRevision with undefined opts when no note is given", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, planReviewerAgent } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      summary: "Needs fixes",
      findings: [{ id: "f1", severity: "important", type: "bug", title: "t", details: "d" }],
      overallVerdict: "changes_requested",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });
});

describe("OrchestratorService.runPlanReview -- formatPlanComment with risks present", () => {
  it("includes a Risks section in the approval comment when the plan has risks", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.PlanReview, planVersion: 1 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1, risks: ["Rate limiting may break the OAuth flow"] }) }),
      ],
      events: [],
    };
    const { deps, planReviewerAgent, linearClient } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" });
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("AI plan review: approved"),
    );
    expect(comment![1]).toContain("**Risks:**");
    expect(comment![1]).toContain("Rate limiting may break the OAuth flow");
  });
});

describe("OrchestratorService.runExecution -- formatExecutionReportComment branches", () => {
  it("collapses the file list into a <details> block when more than 8 files changed, includes a Notes section, and renders a 'skip' check icon", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Implementing }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, executorAgent, reviewerAgent, linearClient } = buildDeps(store);
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file-${i}.ts`);
    const report = makeExecutionReport({
      filesChanged: manyFiles,
      notes: ["Skipped the lint autofixer per repo policy."],
      checks: {
        lint: { status: "skip", details: "not configured" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "ok" },
      },
    });
    executorAgent.run.mockImplementation(async () => {
      store.artifacts.push(asArtifact({ type: "ExecutionReport", version: 1, payloadJson: report }));
      return { report, prNumber: 7 };
    });
    reviewerAgent.run.mockImplementation(async () => {
      const review: Review = { reviewId: "rev-1", summary: "ok", findings: [], overallVerdict: "approved" };
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return review;
    });
    const svc = new OrchestratorService(deps as never);

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    );
    expect(comment![1]).toContain("<details>");
    expect(comment![1]).toContain(`Files changed (${manyFiles.length})`);
    expect(comment![1]).toContain("### Notes");
    expect(comment![1]).toContain("Skipped the lint autofixer per repo policy.");
    expect(comment![1]).toContain(":heavy_minus_sign:");
  });

  it("renders a ':x:' icon for a failing check", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Implementing }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, executorAgent, reviewerAgent, linearClient } = buildDeps(store);
    const report = makeExecutionReport({
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "fail", details: "one test failing" },
      },
    });
    executorAgent.run.mockImplementation(async () => {
      store.artifacts.push(asArtifact({ type: "ExecutionReport", version: 1, payloadJson: report }));
      return { report, prNumber: 7 };
    });
    reviewerAgent.run.mockImplementation(async () => {
      const review: Review = { reviewId: "rev-1", summary: "ok", findings: [], overallVerdict: "approved" };
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return review;
    });
    const svc = new OrchestratorService(deps as never);

    // markReady rejects a failing-checks report (expected -- we only care
    // about the execution report comment posted earlier in the flow).
    await expect(svc.runExecution("run-1")).rejects.toThrow("Cannot mark ready with failing checks");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    );
    expect(comment![1]).toContain(":x:");
    expect(comment![1]).toContain("one test failing");
  });

  it("omits the Files changed section entirely when no files were changed", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Implementing }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, executorAgent, reviewerAgent, linearClient } = buildDeps(store);
    const report = makeExecutionReport({ filesChanged: [] });
    executorAgent.run.mockImplementation(async () => {
      store.artifacts.push(asArtifact({ type: "ExecutionReport", version: 1, payloadJson: report }));
      return { report, prNumber: 7 };
    });
    reviewerAgent.run.mockImplementation(async () => {
      const review: Review = { reviewId: "rev-1", summary: "ok", findings: [], overallVerdict: "approved" };
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return review;
    });
    const svc = new OrchestratorService(deps as never);

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    );
    expect(comment![1]).not.toContain("Files changed");
  });
});

describe("OrchestratorService.runReview -- formatCodeReviewComment with a lineHint", () => {
  it("includes the line number in the finding line when lineHint is present", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AIReview }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const { deps, reviewerAgent, linearClient } = buildDeps(store);
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "Found a line-specific issue",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "src/a.ts", lineHint: 42, title: "Off-by-one", details: "Check the loop bound" },
      ],
      overallVerdict: "changes_requested",
    } satisfies Review);

    const svc = new OrchestratorService(deps as never);
    try {
      await svc.runReview("run-1");
    } catch {
      // runRemediation/markReady may throw downstream (see
      // orchestratorService.review.test.ts); we only care about the comment
      // posted before that point.
    }

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Off-by-one"),
    );
    expect(comment![1]).toContain("src/a.ts:42");
  });
});

describe("OrchestratorService.updateSkillMetrics -- remaining branches (via approveHumanReview)", () => {
  it("falls back to an empty skillIds array for an injection event with no skillIds field", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: {}, createdAt: new Date() },
      ],
    };
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps } = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("stringifies a non-Error thrown while updating a skill's metric", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-1"] }, createdAt: new Date() },
      ],
    };
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockRejectedValue("plain string db error"),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, logger } = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Failed to update skill metric"),
    );
    expect((warnCall![0] as { error: string }).error).toBe("plain string db error");
  });
});

describe("OrchestratorService.retrieveSkillsForPlanning -- query construction branches (via rejectPlan)", () => {
  it("falls back to an empty title when run.linearIssueTitle is null", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1, linearIssueTitle: null, linearIssueDescription: null }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue([]) };
    const { deps, plannerAgent } = buildDeps(store, { agentSkillRepo });
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.any(String),
      expect.any(Number),
    );
    const query = agentSkillRepo.findTopKByRelevance.mock.calls[0][1] as string;
    expect(query.startsWith(" ")).toBe(true);
  });

  it("includes the first 200 chars of linearIssueDescription in the query when present", async () => {
    const longDescription = "D".repeat(300);
    const store: TestStore = {
      run: makeRun({
        state: RunState.AwaitingPlanApproval,
        planVersion: 1,
        linearIssueTitle: "Title",
        linearIssueDescription: longDescription,
      }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue([]) };
    const { deps, plannerAgent } = buildDeps(store, { agentSkillRepo });
    mockPlannerSuccess(plannerAgent, store, makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const query = agentSkillRepo.findTopKByRelevance.mock.calls[0][1] as string;
    expect(query).toContain("D".repeat(200));
    expect(query).not.toContain("D".repeat(300));
  });
});

describe("OrchestratorService -- full success chain through remediation into markReady", () => {
  it("completes runReview -> runRemediation -> markReady end to end when the post-remediation review ends up approved with no blockers", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AIReview }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const { deps, reviewerAgent, remediationAgent, linearClient } = buildDeps(store);
    reviewerAgent.run.mockImplementation(async () => {
      const review: Review = {
        reviewId: "rev-1",
        summary: "One nit",
        findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }],
        overallVerdict: "changes_requested",
      };
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return review;
    });
    remediationAgent.run.mockImplementation(async (_review, executionReport: ExecutionReport) => {
      const newReport = makeExecutionReport({ executionVersion: executionReport.executionVersion + 1 });
      store.artifacts.push(asArtifact({ type: "ExecutionReport", version: newReport.executionVersion, payloadJson: newReport }));
      // Simulate the finding being fully resolved: the next Review read by
      // markReady is approved with no outstanding blockers.
      const approvedReview: Review = { reviewId: "rev-1", summary: "Resolved", findings: [], overallVerdict: "approved" };
      store.artifacts.push(asArtifact({ type: "Review", version: 2, payloadJson: approvedReview }));
      const remediation: Remediation = {
        reviewId: "rev-1",
        resolution: [{ findingId: "f1", status: "accepted", action: "Fixed", rationale: "Confirmed" }],
        readyForHumanReview: true,
        executionReport: newReport,
      };
      return remediation;
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runReview("run-1");

    expect(result).toBeDefined();
    const readyComment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Ready for Human Review"),
    );
    expect(readyComment).toBeDefined();
  });
});
