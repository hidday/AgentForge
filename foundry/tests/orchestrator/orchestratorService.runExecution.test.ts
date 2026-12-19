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
    linearIssueIdentifier: "ENG-1",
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
    workingDirectory: "/repo/test-repo",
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
    summary: "Implemented the change.",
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

function asArtifact(type: string, version: number, payloadJson: unknown, createdAt = new Date()): Artifact {
  return {
    id: `artifact-${type}-${version}`,
    runId: "run-1",
    type: type as Artifact["type"],
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt,
  };
}

function asEvent(eventType: string, createdAt: Date): RunEventRecord {
  return {
    id: `event-${eventType}-${createdAt.getTime()}`,
    runId: "run-1",
    eventType,
    source: "orchestrator",
    payloadJson: {},
    createdAt,
  };
}

const LINEAR_ISSUE = {
  id: "LIN-1",
  identifier: "ENG-1",
  title: "Fix the thing",
  description: "Description",
  branchName: "ai/eng-1-fix-the-thing",
  state: "Implementing",
  labels: [],
  priority: 1,
};

interface Store {
  run: Run;
  artifacts: Artifact[];
  events: RunEventRecord[];
}

function buildDeps(store: Store) {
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
    update: vi.fn().mockImplementation((_id: string, patch: Partial<Run>) => {
      store.run = { ...store.run, ...patch };
      return Promise.resolve(store.run);
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params.type, params.version, params.payloadJson);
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
    create: vi.fn().mockImplementation((params: { eventType: string; payloadJson?: unknown }) => {
      const record = asEvent(params.eventType, new Date());
      store.events.push({ ...record, payloadJson: params.payloadJson ?? {} });
      return Promise.resolve(record);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...store.events])),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue(LINEAR_ISSUE),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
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
    resolveMainRepoPath: vi.fn().mockReturnValue("/repo/test-repo"),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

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
    },
    runRepo,
    eventRepo,
    linearClient,
    gitService,
    executorAgent,
  };
}

describe("OrchestratorService.runExecution", () => {
  it("throws a PolicyViolationError and never invokes the executor when the run is not Implementing", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    let caught: PolicyViolationError | undefined;
    try {
      await svc.runExecution("run-1");
    } catch (err) {
      caught = err as PolicyViolationError;
    }

    expect(caught).toBeInstanceOf(PolicyViolationError);
    expect(caught?.rule).toBe("execute_requires_implementing_state");
    expect(executorAgent.run).not.toHaveBeenCalled();
  });

  it("recovers a stranded execution (ExecutionReport exists without a later EXECUTION_FINISHED) by skipping the executor and delegating to code review", async () => {
    const plan = makePlan();
    const startedAt = new Date("2026-01-01T00:00:00Z");
    const reportAt = new Date("2026-01-01T00:05:00Z");
    const report = makeExecutionReport();
    const store: Store = {
      run: makeRun({ prNumber: 42 }),
      artifacts: [asArtifact("Plan", 1, plan), asArtifact("ExecutionReport", 1, report, reportAt)],
      events: [asEvent(RunEvent.EXECUTION_STARTED, startedAt)],
    };
    const { deps, eventRepo, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const finalRun = makeRun({ state: RunState.ReadyForHumanReview });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(finalRun);

    const result = await svc.runExecution("run-1");

    expect(result).toBe(finalRun);
    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: RunEvent.EXECUTION_FINISHED,
        payloadJson: expect.objectContaining({ recovered: true }),
      }),
    );
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("recovers a stranded execution even when an EXECUTION_FINISHED event exists, as long as it predates the report", async () => {
    const plan = makePlan();
    const startedAt = new Date("2026-01-01T00:00:00Z");
    const staleFinishedAt = new Date("2026-01-01T00:01:00Z");
    const reportAt = new Date("2026-01-01T00:05:00Z");
    const report = makeExecutionReport();
    const store: Store = {
      run: makeRun({ prNumber: 42 }),
      artifacts: [asArtifact("Plan", 1, plan), asArtifact("ExecutionReport", 1, report, reportAt)],
      events: [asEvent(RunEvent.EXECUTION_STARTED, startedAt), asEvent(RunEvent.EXECUTION_FINISHED, staleFinishedAt)],
    };
    const { deps, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const finalRun = makeRun({ state: RunState.ReadyForHumanReview });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(finalRun);

    const result = await svc.runExecution("run-1");

    expect(result).toBe(finalRun);
    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("passes the operator note through to the executor agent when opts.note is provided", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ branchName: "ai/run-1", prNumber: null }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 13 });
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    await svc.runExecution("run-1", { note: "focus on the auth flow" });

    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      { existingBranch: "ai/run-1", existingPR: null },
      { operatorNote: "focus on the auth flow" },
    );
  });

  it("commits a checkpoint, runs the executor, persists the PR number, and delegates to code review", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ branchName: "ai/run-1", prNumber: null }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, runRepo, eventRepo, linearClient, gitService, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const report = makeExecutionReport();
    executorAgent.run.mockResolvedValue({ report, prNumber: 7 });
    const finalRun = makeRun({ state: RunState.ReadyForHumanReview });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(finalRun);

    const result = await svc.runExecution("run-1");

    expect(result).toBe(finalRun);
    expect(gitService.assertBranch).toHaveBeenCalledWith("/repo/test-repo", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/repo/test-repo",
      "ai/run-1",
      "[AI] WIP: checkpoint before executor run",
    );
    expect(runRepo.update).toHaveBeenCalledWith("run-1", { prNumber: 7, executorRuntime: "claude-code" });

    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).toEqual([RunEvent.EXECUTION_STARTED, RunEvent.EXECUTION_FINISHED]);
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Execution Report"));
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("skips the checkpoint commit when the run has no branch name", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ branchName: null, prNumber: null }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, gitService, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 9 });
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("handles an executor timeout by recording EXECUTION_TIMEOUT, blocking the run, and posting a comment without invoking review", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ branchName: "ai/run-1", prNumber: null }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, eventRepo, linearClient, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));
    const runReviewSpy = vi.spyOn(svc, "runReview");

    const result = await svc.runExecution("run-1");

    expect(result.state).toBe(RunState.AIBlocked);
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "EXECUTION_TIMEOUT",
        payloadJson: { agent: "executor", timeoutMs: 600_000 },
      }),
    );
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: RunEvent.BLOCKED,
        payloadJson: expect.objectContaining({ reason: expect.stringContaining("10m") }),
      }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Executor timed out after 10 minutes"),
    );
    expect(runReviewSpy).not.toHaveBeenCalled();
  });

  it("rethrows non-timeout errors from the executor without blocking the run", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ branchName: "ai/run-1", prNumber: null }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, eventRepo, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    executorAgent.run.mockRejectedValue(new Error("boom"));

    await expect(svc.runExecution("run-1")).rejects.toThrow("boom");

    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).not.toContain(RunEvent.BLOCKED);
  });

  it("throws a PolicyViolationError and does not finish execution when the executor exceeds the max-files policy", async () => {
    const plan = makePlan();
    const store: Store = {
      run: makeRun({ branchName: "ai/run-1", prNumber: null }),
      artifacts: [asArtifact("Plan", 1, plan)],
      events: [],
    };
    const { deps, eventRepo, executorAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const report = makeExecutionReport({
      filesChanged: Array.from({ length: 20 }, (_, i) => `src/file${i}.ts`),
    });
    executorAgent.run.mockResolvedValue({ report, prNumber: 11 });
    const runReviewSpy = vi.spyOn(svc, "runReview");

    let caught: PolicyViolationError | undefined;
    try {
      await svc.runExecution("run-1");
    } catch (err) {
      caught = err as PolicyViolationError;
    }

    expect(caught).toBeInstanceOf(PolicyViolationError);
    expect(caught?.rule).toBe("executor_exceeded_max_files");
    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).not.toContain(RunEvent.EXECUTION_FINISHED);
    expect(runReviewSpy).not.toHaveBeenCalled();
  });
});
