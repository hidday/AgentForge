import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, RunEventRecord, ArtifactType } from "../../src/domain/types.js";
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
    planVersion: 5,
    approvedPlanVersion: 5,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wt",
    latestArtifactVersion: 5,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 5,
    summary: "Test plan",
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
    summary: "Did the thing",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks solid",
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 5,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function makeFakeRunRepo(initialRun: Run) {
  let current = { ...initialRun };
  return {
    findById: vi.fn(async (id: string) => (id === current.id ? { ...current } : null)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    update: vi.fn(async (_id: string, patch: Partial<Run>) => {
      current = { ...current, ...patch };
      return { ...current };
    }),
    updateState: vi.fn(async (_id: string, state: RunState) => {
      current = { ...current, state };
      return { ...current };
    }),
    getCurrent: () => current,
  };
}

function makeFakeArtifactRepo(initial: Partial<Record<ArtifactType, unknown>> = {}) {
  const store = new Map<string, Artifact>();
  for (const [type, payload] of Object.entries(initial)) {
    store.set(type, makeArtifact({ type: type as ArtifactType, payloadJson: payload }));
  }
  return {
    create: vi.fn(async (params: { type: ArtifactType; [k: string]: unknown }) => {
      const artifact = makeArtifact(params as Partial<Artifact>);
      store.set(params.type, artifact);
      return artifact;
    }),
    findByRunId: vi.fn(async () => Array.from(store.values())),
    findLatestByType: vi.fn(async (_runId: string, type: string) => store.get(type) ?? null),
  };
}

function makeFakeEventRepo(initialEvents: RunEventRecord[] = []) {
  const events = [...initialEvents];
  return {
    create: vi.fn(async (params: Record<string, unknown>) => {
      const evt: RunEventRecord = {
        id: `evt-${events.length}`,
        runId: params.runId as string,
        eventType: params.eventType as string,
        source: params.source as string,
        payloadJson: params.payloadJson ?? {},
        createdAt: new Date(),
      };
      events.push(evt);
      return evt;
    }),
    findByRunId: vi.fn(async () => [...events]),
  };
}

function buildDeps(run: Run, plan: Plan, initialEvents: RunEventRecord[] = []) {
  const runRepo = makeFakeRunRepo(run);
  const artifactRepo = makeFakeArtifactRepo({ Plan: plan });
  const eventRepo = makeFakeEventRepo(initialEvents);

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/run-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue(""),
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

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };

  const deps = {
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    gitService,
    repoRegistry,
    linearSync,
    githubSync,
    plannerAgent: { run: vi.fn() },
    planReviewerAgent: { run: vi.fn() },
    planReviserAgent: { run: vi.fn() },
    executorAgent,
    reviewerAgent,
    remediationAgent: { run: vi.fn() },
    logger,
    dashboardEmitter: undefined,
  };

  return { deps, runRepo, artifactRepo, eventRepo, linearClient, gitService, executorAgent, reviewerAgent, logger };
}

describe("OrchestratorService.runExecution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("invokes the executor, persists the PR number, finishes execution, and hands off to runReview", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, runRepo, executorAgent, linearClient, gitService } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);

    const reviewRunResult = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 123 });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(reviewRunResult);

    const report = makeExecutionReport();
    executorAgent.run.mockResolvedValue({ report, prNumber: 123 });

    const result = await svc.runExecution("run-1");

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/wt", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/wt",
      "ai/run-1",
      expect.stringContaining("checkpoint"),
    );
    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      { existingBranch: "ai/run-1", existingPR: null },
      undefined,
    );
    expect(runRepo.update).toHaveBeenCalledWith("run-1", {
      prNumber: 123,
      executorRuntime: "claude-code",
    });
    expect(runRepo.getCurrent().state).toBe(RunState.AIReview);

    const commentCall = linearClient.postComment.mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("Execution Report"),
    );
    expect(commentCall).toBeDefined();
    expect(commentCall![1]).toContain("90%");

    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(reviewRunResult);
  });

  it("passes an operator note through to the executor agent", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, executorAgent } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 1 });

    await svc.runExecution("run-1", { note: "focus on perf" });

    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      expect.anything(),
      { operatorNote: "focus on perf" },
    );
  });

  it("skips the WIP checkpoint commit when the run has no branch yet", async () => {
    const run = makeRun({ branchName: null });
    const plan = makePlan();
    const { deps, executorAgent, gitService } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 1 });

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("records a BLOCKED transition and notifies Linear when the executor times out", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, runRepo, executorAgent, linearClient, eventRepo } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview");

    executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor-agent", 600_000));

    const result = await svc.runExecution("run-1");

    const timeoutEvent = eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "EXECUTION_TIMEOUT",
    );
    expect(timeoutEvent).toBeDefined();
    expect((timeoutEvent![0] as { payloadJson: { agent: string; timeoutMs: number } }).payloadJson).toEqual({
      agent: "executor-agent",
      timeoutMs: 600_000,
    });

    expect(runRepo.getCurrent().state).toBe(RunState.AIBlocked);

    const timeoutComment = linearClient.postComment.mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("timed out"),
    );
    expect(timeoutComment).toBeDefined();
    expect(timeoutComment![1]).toContain("10 minutes");

    expect(runReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.AIBlocked);
  });

  it("propagates non-timeout errors from the executor without transitioning state", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, executorAgent, runRepo } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview");

    executorAgent.run.mockRejectedValue(new Error("executor crashed"));

    await expect(svc.runExecution("run-1")).rejects.toThrow("executor crashed");
    expect(runRepo.getCurrent().state).toBe(RunState.Implementing);
  });

  it("throws a PolicyViolationError and never calls the executor when the run is not in Implementing state", async () => {
    const run = makeRun({ state: RunState.Todo });
    const plan = makePlan();
    const { deps, executorAgent } = buildDeps(run, plan);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
    expect(executorAgent.run).not.toHaveBeenCalled();
  });

  it("throws and leaves the transition unrecorded when the executor touches a protected path", async () => {
    const run = makeRun();
    const plan = makePlan();
    const { deps, executorAgent, runRepo, linearClient } = buildDeps(run, plan);
    // Override protected paths so the produced file change violates policy.
    (deps.repoRegistry.getRepoByName as ReturnType<typeof vi.fn>).mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: ["secrets/"],
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 10,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    });
    const svc = new OrchestratorService(deps as never);

    executorAgent.run.mockResolvedValue({
      report: makeExecutionReport({ filesChanged: ["secrets/key.txt"] }),
      prNumber: 123,
    });

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
    // prNumber was already persisted before the policy check ran...
    expect(runRepo.getCurrent().prNumber).toBe(123);
    // ...but the state transition and comment for a finished execution never happened.
    expect(runRepo.getCurrent().state).toBe(RunState.Implementing);
    expect(
      linearClient.postComment.mock.calls.some((c: unknown[]) =>
        (c[1] as string).includes("Execution Report"),
      ),
    ).toBe(false);
  });

  it("recovers a stranded execution (report persisted, EXECUTION_FINISHED never recorded) without re-running the executor", async () => {
    const run = makeRun({ prNumber: 77 });
    const plan = makePlan();
    const reportCreatedAt = new Date("2024-01-01T00:05:00Z");
    const startedAt = new Date("2024-01-01T00:00:00Z");
    const initialEvents: RunEventRecord[] = [
      {
        id: "evt-start",
        runId: "run-1",
        eventType: RunEvent.EXECUTION_STARTED,
        source: "orchestrator",
        payloadJson: {},
        createdAt: startedAt,
      },
    ];
    const { deps, executorAgent, eventRepo, runRepo } = buildDeps(run, plan, initialEvents);
    // Seed the ExecutionReport artifact to simulate the agent having already
    // persisted it before the process crashed.
    (deps.artifactRepo.findLatestByType as ReturnType<typeof vi.fn>).mockImplementation(
      async (_runId: string, type: string) => {
        if (type === "Plan") return makeArtifact({ type: "Plan", payloadJson: plan });
        if (type === "ExecutionReport") {
          return makeArtifact({
            type: "ExecutionReport",
            payloadJson: makeExecutionReport(),
            createdAt: reportCreatedAt,
          });
        }
        return null;
      },
    );
    const svc = new OrchestratorService(deps as never);
    const reviewResult = makeRun({ state: RunState.AIReview });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(reviewResult);

    const result = await svc.runExecution("run-1");

    expect(executorAgent.run).not.toHaveBeenCalled();
    const finishedEvent = eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.EXECUTION_FINISHED,
    );
    expect(finishedEvent).toBeDefined();
    expect(
      (finishedEvent![0] as { payloadJson: { recovered: boolean } }).payloadJson.recovered,
    ).toBe(true);
    expect(runRepo.getCurrent().state).toBe(RunState.AIReview);
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(reviewResult);
  });

  it("does not treat the report as recovered (and still runs the executor) when a newer EXECUTION_STARTED followed it", async () => {
    const run = makeRun({ prNumber: 77 });
    const plan = makePlan();
    const reportCreatedAt = new Date("2024-01-01T00:00:00Z");
    const newerStart = new Date("2024-01-01T01:00:00Z");
    const initialEvents: RunEventRecord[] = [
      {
        id: "evt-start",
        runId: "run-1",
        eventType: RunEvent.EXECUTION_STARTED,
        source: "orchestrator",
        payloadJson: {},
        createdAt: newerStart,
      },
    ];
    const { deps, executorAgent } = buildDeps(run, plan, initialEvents);
    (deps.artifactRepo.findLatestByType as ReturnType<typeof vi.fn>).mockImplementation(
      async (_runId: string, type: string) => {
        if (type === "Plan") return makeArtifact({ type: "Plan", payloadJson: plan });
        if (type === "ExecutionReport") {
          return makeArtifact({
            type: "ExecutionReport",
            payloadJson: makeExecutionReport(),
            createdAt: reportCreatedAt,
          });
        }
        return null;
      },
    );
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 77 });

    await svc.runExecution("run-1");

    expect(executorAgent.run).toHaveBeenCalled();
  });
});
