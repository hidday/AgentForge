import { describe, it, expect, vi, afterEach } from "vitest";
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
    prNumber: 42,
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
    summary: "Implementation complete.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks solid.",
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

function makeEvent(
  eventType: string,
  createdAt: Date,
  overrides: Partial<RunEventRecord> = {},
): RunEventRecord {
  return {
    id: `evt-${eventType}-${createdAt.getTime()}`,
    runId: "run-1",
    eventType,
    source: "test",
    payloadJson: {},
    createdAt,
    ...overrides,
  };
}

function buildDeps() {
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
      protectedPaths: ["protected/"],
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
    postExecutionReportUpdate: vi.fn(),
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
    executorAgent,
    gitService,
    logger,
  };
}

const SENTINEL_REVIEW_RESULT = makeRun({ state: RunState.ReadyForHumanReview });

describe("OrchestratorService.runExecution", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("happy path: commits WIP checkpoint, runs the executor, persists prNumber, enforces executor paths, transitions to AIReview, and hands off to runReview", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, linearClient, executorAgent, gitService } =
      buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, prNumber: null });
    const plan = makePlan({ planVersion: 1 });
    const report = makeExecutionReport({ filesChanged: ["src/foo.ts"] });

    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, plan));
      if (type === "ExecutionReport") return Promise.resolve(null);
      return Promise.resolve(null);
    });
    executorAgent.run.mockResolvedValue({ report, prNumber: 99 });
    runRepo.update.mockResolvedValue(makeRun({ prNumber: 99, executorRuntime: "claude-code" }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview, prNumber: 99 }));

    const result = await svc.runExecution("run-1");

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/run-1",
      "[AI] WIP: checkpoint before executor run",
    );

    expect(
      (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.some(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.EXECUTION_STARTED,
      ),
    ).toBe(true);

    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.objectContaining({ issue: expect.anything() }),
      "run-1",
      { existingBranch: "ai/run-1", existingPR: null },
      undefined,
    );

    expect(runRepo.update).toHaveBeenCalledWith("run-1", {
      prNumber: 99,
      executorRuntime: "claude-code",
    });

    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AIReview);

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("Execution Report");

    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(SENTINEL_REVIEW_RESULT);
  });

  it("passes an operator note through to the executor agent", async () => {
    const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

    const run = makeRun({ branchName: null });
    const plan = makePlan();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, plan)) : Promise.resolve(null),
    );
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 7 });
    runRepo.update.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1", { note: "Prefer approach B" });

    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      expect.objectContaining({ existingBranch: null }),
      { operatorNote: "Prefer approach B" },
    );
  });

  it("skips git checkpoint commit when the run has no branchName", async () => {
    const { deps, runRepo, artifactRepo, executorAgent, gitService } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

    const run = makeRun({ branchName: null });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 7 });
    runRepo.update.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });

  describe("crash-recovery idempotency", () => {
    it("recovers a stranded execution: skips the executor, records EXECUTION_FINISHED(recovered), and hands off to runReview", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, executorAgent, logger } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

      const run = makeRun({ prNumber: 42 });
      const reportCreatedAt = new Date("2026-01-01T00:05:00Z");
      const existingReport = asArtifact("ExecutionReport", 1, makeExecutionReport());
      existingReport.createdAt = reportCreatedAt;

      runRepo.findById.mockResolvedValue(run);
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
        if (type === "ExecutionReport") return Promise.resolve(existingReport);
        return Promise.resolve(null);
      });
      eventRepo.findByRunId.mockResolvedValue([
        makeEvent(RunEvent.EXECUTION_STARTED, new Date("2026-01-01T00:00:00Z")),
      ]);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

      const result = await svc.runExecution("run-1");

      expect(executorAgent.run).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", prNumber: 42 }),
        expect.stringContaining("Recovered stranded execution"),
      );

      const recoveredEventCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.EXECUTION_FINISHED,
      );
      expect(recoveredEventCall).toBeDefined();
      expect(
        (recoveredEventCall![0] as { payloadJson: { recovered: boolean } }).payloadJson.recovered,
      ).toBe(true);

      expect(runReviewSpy).toHaveBeenCalledWith("run-1");
      expect(result).toBe(SENTINEL_REVIEW_RESULT);
    });

    it("does NOT recover (runs the executor normally) when EXECUTION_FINISHED was already recorded after the report", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, executorAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

      const run = makeRun({ prNumber: 42 });
      const reportCreatedAt = new Date("2026-01-01T00:05:00Z");
      const existingReport = asArtifact("ExecutionReport", 1, makeExecutionReport());
      existingReport.createdAt = reportCreatedAt;

      runRepo.findById.mockResolvedValue(run);
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
        if (type === "ExecutionReport") return Promise.resolve(existingReport);
        return Promise.resolve(null);
      });
      eventRepo.findByRunId.mockResolvedValue([
        makeEvent(RunEvent.EXECUTION_STARTED, new Date("2026-01-01T00:00:00Z")),
        makeEvent(RunEvent.EXECUTION_FINISHED, new Date("2026-01-01T00:10:00Z")),
      ]);
      executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 });
      runRepo.update.mockResolvedValue(makeRun({ prNumber: 42 }));
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

      await svc.runExecution("run-1");

      expect(executorAgent.run).toHaveBeenCalledTimes(1);
    });

    it("does NOT recover when the report predates the last EXECUTION_STARTED (report is stale)", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, executorAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

      const run = makeRun({ prNumber: 42 });
      const existingReport = asArtifact("ExecutionReport", 1, makeExecutionReport());
      existingReport.createdAt = new Date("2026-01-01T00:00:00Z");

      runRepo.findById.mockResolvedValue(run);
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
        if (type === "ExecutionReport") return Promise.resolve(existingReport);
        return Promise.resolve(null);
      });
      eventRepo.findByRunId.mockResolvedValue([
        makeEvent(RunEvent.EXECUTION_STARTED, new Date("2026-01-01T00:10:00Z")),
      ]);
      executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 });
      runRepo.update.mockResolvedValue(makeRun({ prNumber: 42 }));
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

      await svc.runExecution("run-1");

      expect(executorAgent.run).toHaveBeenCalledTimes(1);
    });

    it("does not attempt recovery when an ExecutionReport exists but the run has no prNumber yet", async () => {
      const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      vi.spyOn(svc, "runReview").mockResolvedValue(SENTINEL_REVIEW_RESULT);

      const run = makeRun({ prNumber: null });
      runRepo.findById.mockResolvedValue(run);
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
        if (type === "ExecutionReport") return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
        return Promise.resolve(null);
      });
      executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 55 });
      runRepo.update.mockResolvedValue(makeRun({ prNumber: 55 }));
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

      await svc.runExecution("run-1");

      expect(executorAgent.run).toHaveBeenCalledTimes(1);
    });
  });

  describe("error handling", () => {
    it("on AgentTimeoutError: records EXECUTION_TIMEOUT, transitions to AIBlocked, posts a comment, and returns without calling runReview", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, linearClient, executorAgent, logger } =
        buildDeps();
      const svc = new OrchestratorService(deps as never);
      const runReviewSpy = vi.spyOn(svc, "runReview");

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
        type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
      );
      executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));
      const blockedRun = makeRun({ state: RunState.AIBlocked });
      runRepo.updateState.mockResolvedValue(blockedRun);

      const result = await svc.runExecution("run-1");

      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", timeoutMs: 600_000, agent: "executor" }),
        "Executor agent timed out",
      );

      const timeoutEventCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === "EXECUTION_TIMEOUT",
      );
      expect(timeoutEventCall).toBeDefined();
      expect(
        (timeoutEventCall![0] as { payloadJson: { agent: string; timeoutMs: number } }).payloadJson,
      ).toEqual({ agent: "executor", timeoutMs: 600_000 });

      expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AIBlocked);

      const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
      expect(comment).toContain("Executor timed out after 10 minutes");

      expect(runReviewSpy).not.toHaveBeenCalled();
      expect(result).toBe(blockedRun);
    });

    it("rethrows non-timeout errors from the executor agent", async () => {
      const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      vi.spyOn(svc, "runReview");

      runRepo.findById.mockResolvedValue(makeRun());
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
        type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
      );
      executorAgent.run.mockRejectedValue(new Error("boom"));

      await expect(svc.runExecution("run-1")).rejects.toThrow("boom");
    });

    it("propagates a PolicyViolationError from assertCanExecute (wrong state) without calling the executor", async () => {
      const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Todo }));
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
        type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
      );

      await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
      expect(executorAgent.run).not.toHaveBeenCalled();
    });

    it("propagates a PolicyViolationError when the executor touches a protected path, after persisting prNumber but before transitioning to AIReview", async () => {
      const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun());
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
        type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
      );
      const badReport = makeExecutionReport({ filesChanged: ["protected/secret.ts"] });
      executorAgent.run.mockResolvedValue({ report: badReport, prNumber: 99 });
      runRepo.update.mockResolvedValue(makeRun({ prNumber: 99 }));

      await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);

      expect(runRepo.update).toHaveBeenCalledWith("run-1", {
        prNumber: 99,
        executorRuntime: "claude-code",
      });
      expect(runRepo.updateState).not.toHaveBeenCalled();
    });
  });
});
