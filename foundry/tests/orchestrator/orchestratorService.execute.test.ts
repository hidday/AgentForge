import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, RunEventRecord } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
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
  };

  const githubClient = { getPRDiff: vi.fn().mockResolvedValue("diff") };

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
        maxFilesChanged: 2,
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

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  // Mirrors the real ReviewerAgent, which persists its own Review artifact.
  // Default: approves with no findings, so runReview's happy path can reach
  // markReady without every test having to set this up itself.
  const reviewerAgent = {
    run: vi.fn().mockImplementation(async () => {
      const review = { reviewId: "rev-1", summary: "ok", findings: [], overallVerdict: "approved" as const };
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return review;
    }),
  };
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
    executorAgent,
    reviewerAgent,
    gitService,
    linearClient,
    logger,
  };
}

/**
 * Mirrors the real ExecutorAgent, which persists its own ExecutionReport
 * artifact as a side effect of running. Tests that need runExecution to
 * proceed into runReview (which reads the latest ExecutionReport artifact)
 * must use this instead of a plain mockResolvedValue.
 */
function mockExecutorSuccess(
  built: ReturnType<typeof buildDeps>,
  store: TestStore,
  report: ExecutionReport,
  prNumber: number,
) {
  built.executorAgent.run.mockImplementation(async () => {
    const existing = store.artifacts.filter((a) => a.type === "ExecutionReport");
    const version = existing.length === 0 ? 1 : Math.max(...existing.map((a) => a.version)) + 1;
    store.artifacts.push(asArtifact({ type: "ExecutionReport", version, payloadJson: report }));
    return { report, prNumber };
  });
}

describe("OrchestratorService.runExecution", () => {
  it("happy path: checkpoints, runs executor, enforces executor path policy, transitions to AIReview and proceeds to review", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    const report = makeExecutionReport({ filesChanged: ["src/a.ts"] });
    mockExecutorSuccess(built, store, report, 42);

    const result = await svc.runExecution("run-1");

    expect(built.gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
    expect(built.gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/run-1",
      expect.stringContaining("checkpoint"),
    );
    expect(built.executorAgent.run).toHaveBeenCalledTimes(1);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.EXECUTION_STARTED);
    expect(eventTypes).toContain(RunEvent.EXECUTION_FINISHED);

    // Proceeded into runReview, which (via the AIReview mocks) approves and marks ready.
    expect(built.reviewerAgent.run).toHaveBeenCalledTimes(1);
    expect(result).toBeDefined();
  });

  it("skips the git checkpoint when the run has no branchName", async () => {
    const store: TestStore = {
      run: makeRun({ branchName: null }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    mockExecutorSuccess(built, store, makeExecutionReport(), 42);

    await svc.runExecution("run-1");

    expect(built.gitService.assertBranch).not.toHaveBeenCalled();
    expect(built.gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("recovers a stranded execution: existing ExecutionReport after the last EXECUTION_STARTED with no later EXECUTION_FINISHED skips the executor", async () => {
    const startedAt = new Date("2026-01-01T00:00:00Z");
    const reportAt = new Date("2026-01-01T00:05:00Z");
    const store: TestStore = {
      run: makeRun({ prNumber: 99 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        {
          ...asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
          createdAt: reportAt,
        },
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
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await svc.runExecution("run-1");

    // Executor should NOT have been invoked; we recovered instead.
    expect(built.executorAgent.run).not.toHaveBeenCalled();

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.EXECUTION_FINISHED);
    const finishedCall = built.eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.EXECUTION_FINISHED,
    );
    expect(
      (finishedCall![0] as { payloadJson: { recovered: boolean } }).payloadJson.recovered,
    ).toBe(true);

    // Proceeded directly into review.
    expect(built.reviewerAgent.run).toHaveBeenCalledTimes(1);
  });

  it("does NOT treat the run as stranded when EXECUTION_FINISHED was already recorded after the report (normal re-entry runs the executor again)", async () => {
    const startedAt = new Date("2026-01-01T00:00:00Z");
    const reportAt = new Date("2026-01-01T00:05:00Z");
    const finishedAt = new Date("2026-01-01T00:06:00Z");
    const store: TestStore = {
      run: makeRun({ prNumber: 99 }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        {
          ...asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
          createdAt: reportAt,
        },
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
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    mockExecutorSuccess(built, store, makeExecutionReport(), 99);

    await svc.runExecution("run-1");

    // Not recovered -- the executor ran normally.
    expect(built.executorAgent.run).toHaveBeenCalledTimes(1);
  });

  it("does NOT treat the run as stranded when the run has no prNumber yet", async () => {
    const store: TestStore = {
      run: makeRun({ prNumber: null }),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    mockExecutorSuccess(built, store, makeExecutionReport(), 50);

    await svc.runExecution("run-1");

    expect(built.executorAgent.run).toHaveBeenCalledTimes(1);
  });

  it("catches AgentTimeoutError from the executor, records EXECUTION_TIMEOUT, blocks the run, and posts a comment", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    const timeoutErr = new AgentTimeoutError("executor-agent", 1_800_000);
    built.executorAgent.run.mockRejectedValue(timeoutErr);

    const result = await svc.runExecution("run-1");

    expect(result.state).toBe(RunState.AIBlocked);
    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain("EXECUTION_TIMEOUT");
    expect(eventTypes).toContain(RunEvent.BLOCKED);
    expect(eventTypes).not.toContain(RunEvent.EXECUTION_FINISHED);

    const timeoutEvent = built.eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "EXECUTION_TIMEOUT",
    );
    expect(
      (timeoutEvent![0] as { payloadJson: { agent: string; timeoutMs: number } }).payloadJson,
    ).toEqual({ agent: "executor-agent", timeoutMs: 1_800_000 });

    const commentCall = (built.linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("timed out"),
    );
    expect(commentCall).toBeDefined();

    // Did not proceed to review.
    expect(built.reviewerAgent.run).not.toHaveBeenCalled();
  });

  it("re-throws a non-timeout error from the executor without blocking the run", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    const boom = new Error("executor crashed unexpectedly");
    built.executorAgent.run.mockRejectedValue(boom);

    await expect(svc.runExecution("run-1")).rejects.toThrow("executor crashed unexpectedly");

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).not.toContain(RunEvent.BLOCKED);
    expect(eventTypes).not.toContain("EXECUTION_TIMEOUT");
  });

  it("propagates PolicyViolationError from assertCanExecute when the run is not in Implementing state (and never starts the executor)", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.executorAgent.run).not.toHaveBeenCalled();
  });

  it("propagates PolicyViolationError from assertExecutorPaths when the executor changes more files than allowed, and does not finish the run", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    // getDefaultRepo's constraints.maxFilesChanged is 2 (see buildDeps).
    const report = makeExecutionReport({ filesChanged: ["a.ts", "b.ts", "c.ts"] });
    built.executorAgent.run.mockResolvedValue({ report, prNumber: 7 });

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).not.toContain(RunEvent.EXECUTION_FINISHED);
    expect(built.reviewerAgent.run).not.toHaveBeenCalled();
  });

  it("passes an operator note through to the executor agent when provided", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    mockExecutorSuccess(built, store, makeExecutionReport(), 7);

    await svc.runExecution("run-1", { note: "Please use the new SDK" });

    expect(built.executorAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      expect.anything(),
      { operatorNote: "Please use the new SDK" },
    );
  });
});
