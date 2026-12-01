import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { Run, Artifact, ArtifactType, RunEventRecord } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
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
    prNumber: null,
    state: RunState.Implementing,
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
    filesChanged: ["src/a.ts", "src/b.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: ["Did a thing"],
    prDraftCreated: true,
    score: 0.95,
    scoreRationale: "All checks green.",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Looks solid",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function asArtifact(
  type: ArtifactType,
  version: number,
  payloadJson: unknown,
  createdAt = new Date(),
): Artifact {
  return {
    id: `artifact-${type}-${version}`,
    runId: "run-1",
    type,
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt,
  };
}

interface Store {
  state: RunState;
  run: Run;
  artifacts: Artifact[];
  events: RunEventRecord[];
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
    create: vi.fn().mockImplementation((params: { eventType: string; runId: string; source: string; payloadJson?: unknown }) => {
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
      project: "test-project",
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff content"),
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
    postReviewFindings: vi.fn().mockResolvedValue(new Map([["f1", 123]])),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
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
    githubClient,
    githubSync,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    gitService,
    logger,
  };
}

/**
 * The real ExecutorAgent/ReviewerAgent/RemediationAgent persist their output
 * artifacts as a side effect of `.run()`. The orchestrator relies on this (it
 * re-reads the latest artifact via `artifactRepo.findLatestByType` rather than
 * trusting the in-memory return value in later steps), so these mocks must do
 * the same to faithfully exercise the orchestrator's artifact-driven control
 * flow.
 */
function wireExecutorAgent(
  executorAgent: { run: ReturnType<typeof vi.fn> },
  artifactRepo: { create: ReturnType<typeof vi.fn> },
  report: ExecutionReport,
  prNumber: number,
): void {
  executorAgent.run.mockImplementation(async () => {
    await artifactRepo.create({
      runId: "run-1",
      type: "ExecutionReport",
      version: report.executionVersion,
      payloadJson: report,
      rawText: "{}",
    });
    return { report, prNumber };
  });
}

function wireReviewerAgent(
  reviewerAgent: { run: ReturnType<typeof vi.fn> },
  artifactRepo: { create: ReturnType<typeof vi.fn> },
  review: Review,
): void {
  reviewerAgent.run.mockImplementation(async () => {
    await artifactRepo.create({
      runId: "run-1",
      type: "Review",
      version: 1,
      payloadJson: review,
      rawText: "{}",
    });
    return review;
  });
}

describe("OrchestratorService.runExecution", () => {
  it("runs the executor, persists the PR number, and chains into runReview (approved)", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun(),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, executorAgent, reviewerAgent, artifactRepo, gitService, linearClient } =
      buildDeps(store);
    wireExecutorAgent(executorAgent, artifactRepo, makeExecutionReport(), 42);
    wireReviewerAgent(reviewerAgent, artifactRepo, makeReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runExecution("run-1");

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalled();
    expect(executorAgent.run).toHaveBeenCalled();
    expect(result.prNumber).toBe(42);
    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Execution Report"),
    );
  });

  it("forwards an operator note to the executor agent", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun(),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, executorAgent, reviewerAgent, artifactRepo } = buildDeps(store);
    wireExecutorAgent(executorAgent, artifactRepo, makeExecutionReport(), 42);
    wireReviewerAgent(reviewerAgent, artifactRepo, makeReview());

    const svc = new OrchestratorService(deps as never);
    await svc.runExecution("run-1", { note: "please be careful" });

    expect(executorAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      expect.anything(),
      { operatorNote: "please be careful" },
    );
  });

  it("skips the git checkpoint commit when the run has no branch name", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun({ branchName: null }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, executorAgent, reviewerAgent, artifactRepo, gitService } = buildDeps(store);
    wireExecutorAgent(executorAgent, artifactRepo, makeExecutionReport(), 7);
    wireReviewerAgent(reviewerAgent, artifactRepo, makeReview());

    const svc = new OrchestratorService(deps as never);
    await svc.runExecution("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("recovers a stranded execution: skips the executor when an ExecutionReport exists without EXECUTION_FINISHED", async () => {
    const reportCreatedAt = new Date("2026-01-01T00:00:10.000Z");
    const startedAt = new Date("2026-01-01T00:00:00.000Z");
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun({ prNumber: 99 }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport(), reportCreatedAt),
      ],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: RunEvent.EXECUTION_STARTED,
          source: "orchestrator",
          payloadJson: {},
          createdAt: startedAt,
        },
      ],
    };
    const { deps, executorAgent, reviewerAgent, artifactRepo, logger } = buildDeps(store);
    wireReviewerAgent(reviewerAgent, artifactRepo, makeReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runExecution("run-1");

    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      expect.stringContaining("Recovered stranded execution"),
    );
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("does not recover when EXECUTION_FINISHED was already recorded after the report (falls through to a normal run)", async () => {
    const reportCreatedAt = new Date("2026-01-01T00:00:10.000Z");
    const startedAt = new Date("2026-01-01T00:00:00.000Z");
    const finishedAt = new Date("2026-01-01T00:00:20.000Z");
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun({ prNumber: 99 }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport(), reportCreatedAt),
      ],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: RunEvent.EXECUTION_STARTED,
          source: "orchestrator",
          payloadJson: {},
          createdAt: startedAt,
        },
        {
          id: "e2",
          runId: "run-1",
          eventType: RunEvent.EXECUTION_FINISHED,
          source: "executor-agent",
          payloadJson: {},
          createdAt: finishedAt,
        },
      ],
    };
    const { deps, executorAgent, reviewerAgent, artifactRepo } = buildDeps(store);
    wireExecutorAgent(executorAgent, artifactRepo, makeExecutionReport({ executionVersion: 2 }), 99);
    wireReviewerAgent(reviewerAgent, artifactRepo, makeReview());

    const svc = new OrchestratorService(deps as never);
    await svc.runExecution("run-1");

    expect(executorAgent.run).toHaveBeenCalled();
  });

  it("pauses the run with BLOCKED when the executor times out", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun(),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, executorAgent, linearClient, eventRepo } = buildDeps(store);
    (executorAgent.run as ReturnType<typeof vi.fn>).mockRejectedValue(
      new AgentTimeoutError("executor", 3_600_000),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runExecution("run-1");

    expect(result.state).toBe(RunState.AIBlocked);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Executor timed out"),
    );
    const eventTypes = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain("EXECUTION_TIMEOUT");
  });

  it("rethrows non-timeout executor errors", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun(),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, executorAgent } = buildDeps(store);
    const boom = new Error("executor crashed");
    (executorAgent.run as ReturnType<typeof vi.fn>).mockRejectedValue(boom);

    const svc = new OrchestratorService(deps as never);
    await expect(svc.runExecution("run-1")).rejects.toThrow("executor crashed");
  });

  it("throws a PolicyViolationError when the run is not in Implementing state", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.runExecution("run-1")).rejects.toThrow(/Cannot execute/);
  });
});

describe("OrchestratorService.runReview", () => {
  it("approved verdict transitions to ReadyForHumanReview via markReady", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 42 }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, reviewerAgent, artifactRepo, githubSync, linearClient } = buildDeps(store);
    wireReviewerAgent(reviewerAgent, artifactRepo, makeReview());

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runReview("run-1");

    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
  });

  it("changes_requested verdict posts review findings to GitHub and invokes remediation", async () => {
    // NOTE: as established in orchestratorService.executionScore.test.ts, markReady
    // (invoked at the end of the remediation lane) re-reads the *latest* "Review"
    // artifact, which is still the pre-remediation changes_requested review (the
    // real RemediationAgent never writes a new Review artifact). This is a
    // pre-existing, out-of-scope quirk, not something introduced by remediation
    // itself -- so this test asserts the steps that run before that point, then
    // confirms the chain fails at the expected (pre-existing) policy check.
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 42 }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, reviewerAgent, remediationAgent, artifactRepo, githubSync, eventRepo } =
      buildDeps(store);
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        {
          id: "f1",
          severity: "important",
          type: "bug",
          file: "src/a.ts",
          lineHint: 10,
          title: "Bug",
          details: "Fix it",
        },
      ],
    });
    wireReviewerAgent(reviewerAgent, artifactRepo, review);
    (remediationAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const newReport = makeExecutionReport({ executionVersion: 2 });
      await artifactRepo.create({
        runId: "run-1",
        type: "ExecutionReport",
        version: 2,
        payloadJson: newReport,
        rawText: "{}",
      });
      return {
        reviewId: review.reviewId,
        resolution: [
          { findingId: "f1", status: "accepted", action: "fixed", rationale: "ok" },
        ],
        readyForHumanReview: true,
        executionReport: newReport,
      };
    });

    const svc = new OrchestratorService(deps as never);
    await expect(svc.runReview("run-1")).rejects.toThrow(/ready_requires_approved_verdict|approved/);

    expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      review.findings,
      "changes_requested",
    );
    expect(remediationAgent.run).toHaveBeenCalled();
    const eventTypes = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REVIEW_CHANGES_REQUESTED);
    expect(eventTypes).toContain(RunEvent.REMEDIATION_FINISHED);
  });

  it("skips posting review findings to GitHub when the review has no findings, even with changes requested", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 42 }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, reviewerAgent, remediationAgent, artifactRepo, githubSync } = buildDeps(store);
    const review = makeReview({ overallVerdict: "changes_requested", findings: [] });
    wireReviewerAgent(reviewerAgent, artifactRepo, review);
    (remediationAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: review.reviewId,
      resolution: [],
      readyForHumanReview: true,
      executionReport: makeExecutionReport({ executionVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    // assertCanRemediate requires at least one finding to remediate, so the
    // chain still fails downstream -- the point under test is that
    // postReviewFindings itself is never invoked for an empty findings list.
    await expect(svc.runReview("run-1")).rejects.toThrow(/without review findings/);

    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
  });

  it("throws a PolicyViolationError when the run has no PR number", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: null }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, githubClient } = buildDeps(store);

    const svc = new OrchestratorService(deps as never);
    await expect(svc.runReview("run-1")).rejects.toThrow(/without an existing PR/);
    expect(githubClient.getPRDiff).not.toHaveBeenCalled();
  });

  it("throws a PolicyViolationError when there is no execution report", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 42 }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.runReview("run-1")).rejects.toThrow(/execution report/);
  });
});

describe("OrchestratorService.runRemediation", () => {
  it("skips branch assertion when the run has no branch name, and skips GitHub sync without a PR", async () => {
    const store: Store = {
      state: RunState.AddressingReview,
      run: makeRun({ state: RunState.AddressingReview, branchName: null, prNumber: null }),
      artifacts: [
        asArtifact("Review", 1, makeReview({ overallVerdict: "changes_requested", findings: [
          { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
        ] })),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, remediationAgent, gitService, githubSync } = buildDeps(store);
    (remediationAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "rev-1",
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed", rationale: "ok" }],
      readyForHumanReview: true,
      executionReport: makeExecutionReport({ executionVersion: 2, checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "ok" },
      } }),
    });

    const svc = new OrchestratorService(deps as never);
    // markReady (invoked at the end of runRemediation) requires an existing PR;
    // this run has none, so the chain fails there -- after the git/GitHub-sync
    // steps under test have already run (or been correctly skipped).
    await expect(svc.runRemediation("run-1", { f1: 5 })).rejects.toThrow(
      /without an existing PR/,
    );

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
    expect(githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });

  it("asserts the branch, commits, and syncs resolutions to GitHub when a branch and PR exist", async () => {
    const store: Store = {
      state: RunState.AddressingReview,
      run: makeRun({ state: RunState.AddressingReview, branchName: "ai/run-1", prNumber: 10 }),
      artifacts: [
        asArtifact("Review", 1, makeReview({ overallVerdict: "changes_requested", findings: [
          { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
        ] })),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, remediationAgent, gitService, githubSync } = buildDeps(store);
    (remediationAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "rev-1",
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed", rationale: "ok" }],
      readyForHumanReview: true,
      executionReport: makeExecutionReport({ executionVersion: 2, checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "ok" },
      } }),
    });

    const svc = new OrchestratorService(deps as never);
    // As above: markReady re-reads the (still changes_requested) Review artifact
    // and rejects there -- a pre-existing, out-of-scope quirk. The git/GitHub
    // sync steps under test run before that point regardless.
    await expect(svc.runRemediation("run-1", { f1: 5 })).rejects.toThrow(/approved/);

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalled();
    expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith(
      "test-repo",
      10,
      expect.objectContaining({ executionVersion: 2 }),
    );
    expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith(
      "test-repo",
      10,
      expect.any(Array),
      { f1: 5 },
    );
  });

  it("throws a PolicyViolationError when the run is not in AddressingReview state", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo }),
      artifacts: [],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.runRemediation("run-1")).rejects.toThrow(/Cannot remediate/);
  });
});

describe("OrchestratorService.markReady", () => {
  it("succeeds when checks are green and the review is approved with no PR number required check failing", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 55 }),
      artifacts: [
        asArtifact("Review", 1, makeReview()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.markReady("run-1");

    expect(result).toBeDefined();
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
  });

  it("throws a PolicyViolationError when there is no PR number", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: null }),
      artifacts: [
        asArtifact("Review", 1, makeReview()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.markReady("run-1")).rejects.toThrow(/ready without an existing PR/);
  });

  it("throws a PolicyViolationError when checks are failing", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 55 }),
      artifacts: [
        asArtifact("Review", 1, makeReview()),
        asArtifact(
          "ExecutionReport",
          1,
          makeExecutionReport({
            checks: {
              lint: { status: "pass", details: "ok" },
              typecheck: { status: "pass", details: "ok" },
              tests: { status: "fail", details: "regression" },
            },
          }),
        ),
      ],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.markReady("run-1")).rejects.toThrow(/failing checks/);
  });

  it("throws a PolicyViolationError when there are unresolved blocker findings", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 55 }),
      artifacts: [
        asArtifact(
          "Review",
          1,
          makeReview({
            findings: [
              {
                id: "f1",
                severity: "blocker",
                type: "bug",
                file: "a.ts",
                title: "Critical bug",
                details: "d",
              },
            ],
          }),
        ),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.markReady("run-1")).rejects.toThrow(/unresolved blocker/);
  });
});
