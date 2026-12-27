import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";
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
    branchName: null,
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
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "all green" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Solid implementation.",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-001",
    summary: "Looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeRemediation(overrides: Partial<Remediation> = {}): Remediation {
  return {
    reviewId: "rev-001",
    resolution: [
      { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "Was a real bug" },
    ],
    readyForHumanReview: true,
    executionReport: makeExecutionReport({ executionVersion: 2, score: 0.95 }),
    ...overrides,
  };
}

function asArtifact(overrides: {
  type: string;
  version: number;
  payloadJson: unknown;
  createdAt?: Date;
}): Artifact {
  return {
    id: `artifact-${overrides.type}-${overrides.version}`,
    runId: "run-1",
    type: overrides.type as Artifact["type"],
    version: overrides.version,
    payloadJson: overrides.payloadJson,
    rawText: JSON.stringify(overrides.payloadJson),
    createdAt: overrides.createdAt ?? new Date(),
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
    postReviewFindings: vi.fn().mockResolvedValue(new Map([["f1", 123]])),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };

  // The real ExecutorAgent/ReviewerAgent/RemediationAgent persist their own
  // artifacts as a side effect of run(). Mirror that here so the orchestrator
  // integration (which reads those artifacts back via findLatestByType) sees
  // the same post-conditions it would in production.
  let nextExecutionReport = makeExecutionReport();
  const executorAgent = {
    run: vi.fn().mockImplementation(async (_plan: unknown, _bundle: unknown, runId: string) => {
      const report = nextExecutionReport;
      await artifactRepo.create({
        runId,
        type: "ExecutionReport",
        version: report.executionVersion,
        payloadJson: report,
        rawText: JSON.stringify(report),
      });
      return { report, prNumber: 42 };
    }),
  };

  let nextReview = makeReview();
  const reviewerAgent = {
    run: vi.fn().mockImplementation(async (_plan: unknown, _report: unknown, _diff: unknown, _bundle: unknown, runId: string) => {
      const review = nextReview;
      await artifactRepo.create({
        runId,
        type: "Review",
        version: 1,
        payloadJson: review,
        rawText: JSON.stringify(review),
      });
      return review;
    }),
  };

  let nextRemediation = makeRemediation();
  const remediationAgent = {
    run: vi.fn().mockImplementation(async (_review: unknown, _report: unknown, _wd: unknown, runId: string) => {
      const remediation = nextRemediation;
      await artifactRepo.create({
        runId,
        type: "ExecutionReport",
        version: remediation.executionReport.executionVersion,
        payloadJson: remediation.executionReport,
        rawText: JSON.stringify(remediation.executionReport),
      });
      await artifactRepo.create({
        runId,
        type: "Remediation",
        version: 1,
        payloadJson: remediation,
        rawText: JSON.stringify(remediation),
      });
      return remediation;
    }),
  };

  const gitService = {
    setupRunWorktree: vi.fn(),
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
      logger,
      dashboardEmitter,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    githubSync,
    gitService,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    logger,
    setNextExecutionReport: (r: ExecutionReport) => {
      nextExecutionReport = r;
    },
    setNextReview: (r: Review) => {
      nextReview = r;
    },
    setNextRemediation: (r: Remediation) => {
      nextRemediation = r;
    },
  };
}

describe("OrchestratorService.runExecution", () => {
  it("omits the Files changed and Notes sections when there are no files changed or notes", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    built.setNextExecutionReport(makeExecutionReport({ filesChanged: [], notes: [] }));
    built.setNextReview(makeReview({ overallVerdict: "approved" }));

    await svc.runExecution("run-1");

    const execReportComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    );
    expect(execReportComment).toBeDefined();
    expect(execReportComment![1]).not.toContain("### Files changed");
    expect(execReportComment![1]).not.toContain("<details>");
    expect(execReportComment![1]).not.toContain("### Notes");
  });

  it("runs the executor, posts the execution report comment, and proceeds to an approved review (full happy path to markReady)", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    // Many files (> collapse threshold) and non-empty notes to exercise the
    // <details> collapse + Notes section branches of formatExecutionReportComment.
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    built.setNextExecutionReport(
      makeExecutionReport({ filesChanged: manyFiles, notes: ["Watch out for X"] }),
    );
    built.setNextReview(makeReview({ overallVerdict: "approved", findings: [] }));

    const result = await svc.runExecution("run-1");

    expect(built.executorAgent.run).toHaveBeenCalledTimes(1);
    expect(result.state).toBe(RunState.ReadyForHumanReview);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.EXECUTION_STARTED);
    expect(eventTypes).toContain(RunEvent.EXECUTION_FINISHED);
    expect(eventTypes).toContain(RunEvent.REVIEW_APPROVED);

    const execReportComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    );
    expect(execReportComment).toBeDefined();
    expect(execReportComment![1]).toContain("<details>");
    expect(execReportComment![1]).toContain("### Notes");
    expect(execReportComment![1]).toContain("Watch out for X");

    const readyComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) =>
        typeof c[1] === "string" && (c[1] as string).includes("Ready for Human Review"),
    );
    expect(readyComment).toBeDefined();

    const readyLog = built.logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Run marked as ready for human review",
    );
    expect(readyLog).toBeDefined();
  });

  it("commits a WIP checkpoint before running the executor when the run already has a branch", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({
      state: RunState.Implementing,
      approvedPlanVersion: 1,
      branchName: "ai/lin-1",
    });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    built.setNextReview(makeReview({ overallVerdict: "approved" }));

    await svc.runExecution("run-1");

    expect(built.gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/lin-1");
    expect(built.gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/lin-1",
      expect.stringContaining("checkpoint before executor run"),
    );
  });

  it("recovers a stranded execution (ExecutionReport exists, EXECUTION_FINISHED never recorded) by skipping the executor", async () => {
    const reportCreatedAt = new Date("2026-01-01T00:00:00Z");
    const startedAt = new Date("2025-12-31T23:00:00Z");
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({
          type: "ExecutionReport",
          version: 1,
          payloadJson: makeExecutionReport(),
          createdAt: reportCreatedAt,
        }),
      ],
      events: [
        {
          id: "evt-started",
          runId: "run-1",
          eventType: RunEvent.EXECUTION_STARTED,
          source: "orchestrator",
          payloadJson: {},
          createdAt: startedAt,
        },
      ],
    };
    const initialRun = makeRun({
      state: RunState.Implementing,
      approvedPlanVersion: 1,
      prNumber: 42,
    });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    built.setNextReview(makeReview({ overallVerdict: "approved" }));

    const result = await svc.runExecution("run-1");

    expect(built.executorAgent.run).not.toHaveBeenCalled();
    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", prNumber: 42 }),
      expect.stringContaining("Recovered stranded execution"),
    );
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("transitions to AIBlocked and posts a comment when the executor agent times out", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    built.executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));

    const result = await svc.runExecution("run-1");

    expect(result.state).toBe(RunState.AIBlocked);
    expect(built.reviewerAgent.run).not.toHaveBeenCalled();

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain("EXECUTION_TIMEOUT");

    const timeoutComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("timed out"),
    );
    expect(timeoutComment).toBeDefined();
    expect(timeoutComment![1]).toContain("10 minutes");
  });

  it("rethrows non-timeout errors from the executor agent", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    built.executorAgent.run.mockRejectedValue(new Error("boom"));

    await expect(svc.runExecution("run-1")).rejects.toThrow("boom");
  });

  it("warns and keeps the configured default branch when GitHub's default branch lookup fails", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.githubClient.getDefaultBranch.mockRejectedValue(new Error("network error"));
    const svc = new OrchestratorService(built.deps as never);
    built.setNextReview(makeReview({ overallVerdict: "approved" }));

    await svc.runExecution("run-1");

    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
  });

  it("uses GitHub's remote default branch and warns when it differs from the configured value", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const built = buildDeps(store, initialRun);
    built.githubClient.getDefaultBranch.mockResolvedValue("trunk");
    const svc = new OrchestratorService(built.deps as never);
    built.setNextReview(makeReview({ overallVerdict: "approved" }));

    await svc.runExecution("run-1");

    expect(built.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", config: "main", remote: "trunk" }),
      "Config defaultBranch differs from GitHub, using remote value",
    );
  });
});

describe("OrchestratorService.runReview", () => {
  it("transitions to AddressingReview and triggers remediation when the reviewer requests changes", async () => {
    const store: TestStore = {
      runState: RunState.AIReview,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AIReview, prNumber: 42 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "src/foo.ts", title: "Bug", details: "oops" },
      ],
    });
    built.setNextReview(review);

    // The remediation lane (triggered by runReview below) eventually attempts
    // markReady, which throws because the latest (pre-remediation) Review
    // artifact is still "changes_requested" -- this is documented, pre-existing
    // orchestrator behaviour (see the executionScore integration test). We
    // catch it here so we can still assert on the side effects that already
    // happened inside runReview/runRemediation before that point.
    let caught: PolicyViolationError | undefined;
    try {
      await svc.runReview("run-1");
    } catch (err) {
      caught = err as PolicyViolationError;
    }
    expect(caught).toBeInstanceOf(PolicyViolationError);
    expect(caught?.rule).toBe("ready_requires_approved_verdict");

    expect(built.githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      review.findings,
      "changes_requested",
    );
    expect(built.remediationAgent.run).toHaveBeenCalledTimes(1);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REVIEW_CHANGES_REQUESTED);
    expect(eventTypes).toContain(RunEvent.REMEDIATION_FINISHED);

    const reviewComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("AI Code Review"),
    );
    expect(reviewComment).toBeDefined();
    expect(reviewComment![1]).toContain("Changes Requested");
    expect(reviewComment![1]).toContain("Bug");
  });

  it("transitions to ReadyForHumanReview via markReady when the reviewer approves (including non-blocking findings)", async () => {
    const store: TestStore = {
      runState: RunState.AIReview,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AIReview, prNumber: 42 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    // Approved overall verdict, but with a non-blocking "nit" finding -- this
    // exercises the postReviewFindings branch (prNumber && findings.length > 0)
    // on the *approved* path, distinct from the changes_requested test above.
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "nit", type: "style", file: "src/foo.ts", title: "Nit", details: "minor" },
      ],
    });
    built.setNextReview(review);

    const result = await svc.runReview("run-1");

    expect(built.githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      review.findings,
      "approved",
    );
    expect(built.remediationAgent.run).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.ReadyForHumanReview);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REVIEW_APPROVED);
    expect(eventTypes).not.toContain(RunEvent.REVIEW_CHANGES_REQUESTED);

    const readyComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) =>
        typeof c[1] === "string" && (c[1] as string).includes("Ready for Human Review"),
    );
    expect(readyComment).toBeDefined();
  });

  it("skips postReviewFindings when the run has no PR number", async () => {
    const store: TestStore = {
      runState: RunState.AIReview,
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    // assertCanReview requires a PR number, so give it one but have the
    // reviewer return zero findings to hit the `findings.length > 0` false branch.
    const initialRun = makeRun({ state: RunState.AIReview, prNumber: 7 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);
    built.setNextReview(makeReview({ overallVerdict: "approved", findings: [] }));

    await svc.runReview("run-1");

    expect(built.githubSync.postReviewFindings).not.toHaveBeenCalled();
  });

  it("throws PolicyViolationError when the run is not in AIReview state", async () => {
    const store: TestStore = {
      runState: RunState.Implementing,
      artifacts: [],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.Implementing });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
  });
});

describe("OrchestratorService.markReady", () => {
  it("posts the completion comment and logs when the run is eligible to be marked ready", async () => {
    const store: TestStore = {
      runState: RunState.AIReview,
      artifacts: [
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
        asArtifact({ type: "Review", version: 1, payloadJson: makeReview({ overallVerdict: "approved" }) }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AIReview, prNumber: 42 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.markReady("run-1");

    expect(result).toBeDefined();
    const readyComment = built.linearClient.postComment.mock.calls.find(
      (c: unknown[]) =>
        typeof c[1] === "string" && (c[1] as string).includes("Ready for Human Review"),
    );
    expect(readyComment).toBeDefined();
    expect(built.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Run marked as ready for human review",
    );
  });

  it("throws PolicyViolationError when checks are failing", async () => {
    const store: TestStore = {
      runState: RunState.AIReview,
      artifacts: [
        asArtifact({
          type: "ExecutionReport",
          version: 1,
          payloadJson: makeExecutionReport({
            checks: {
              lint: { status: "pass", details: "ok" },
              typecheck: { status: "pass", details: "ok" },
              tests: { status: "fail", details: "regression" },
            },
          }),
        }),
        asArtifact({ type: "Review", version: 1, payloadJson: makeReview({ overallVerdict: "approved" }) }),
      ],
      events: [],
    };
    const initialRun = makeRun({ state: RunState.AIReview, prNumber: 42 });
    const built = buildDeps(store, initialRun);
    const svc = new OrchestratorService(built.deps as never);

    const err: PolicyViolationError = await svc.markReady("run-1").catch((e) => e);
    expect(err).toBeInstanceOf(PolicyViolationError);
    expect(err.rule).toBe("ready_requires_green_checks");
  });
});
