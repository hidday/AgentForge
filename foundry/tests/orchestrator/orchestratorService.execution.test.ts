import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact } from "../../src/domain/types.js";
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
    workingDirectory: "/repo/worktree",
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
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "All green.",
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

interface EventRecord {
  id: string;
  runId: string;
  eventType: string;
  source: string;
  payloadJson?: unknown;
  createdAt: Date;
}

interface TestStore {
  run: Run;
  artifacts: Artifact[];
  events: EventRecord[];
}

function buildDeps(store: TestStore) {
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
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve(store.run);
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params);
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
    create: vi.fn().mockImplementation((params: { eventType: string; source: string; payloadJson?: unknown }) => {
      const e: EventRecord = {
        id: `event-${store.events.length + 1}`,
        runId: "run-1",
        eventType: params.eventType,
        source: params.source,
        payloadJson: params.payloadJson,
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
    getPRDiff: vi.fn(),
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
      protectedPaths: ["secrets/"],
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
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = {
    run: vi.fn().mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 }),
  };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/repo"),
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
    executorAgent,
    gitService,
    logger,
  };
}

describe("OrchestratorService.runExecution", () => {
  it("throws a PolicyViolationError when the run is not in Implementing state", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Todo }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
    await expect(svc.runExecution("run-1")).rejects.toMatchObject({
      rule: "execute_requires_implementing_state",
    });
  });

  it("throws a PolicyViolationError when approvedPlanVersion is not set", async () => {
    const store: TestStore = {
      run: makeRun({ approvedPlanVersion: null }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toMatchObject({
      rule: "execute_requires_explicit_approval",
    });
  });

  it("throws a PolicyViolationError when the plan version does not match the approved version", async () => {
    const store: TestStore = {
      run: makeRun({ approvedPlanVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 2, payloadJson: makePlan({ planVersion: 2 }) })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toMatchObject({
      rule: "execute_plan_version_mismatch",
    });
  });

  it("happy path: checkpoints, runs the executor, records EXECUTION_FINISHED, posts the report, and delegates to runReview", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

    await svc.runExecution("run-1");

    expect(built.gitService.commitAndPush).toHaveBeenCalledWith(
      "/repo/worktree",
      "ai/run-1",
      expect.stringContaining("checkpoint"),
    );
    expect(built.executorAgent.run).toHaveBeenCalledTimes(1);
    expect(store.run.prNumber).toBe(42);
    expect(store.run.state).toBe(RunState.AIReview);
    expect(built.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Execution Report"),
    );
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");

    const eventTypes = store.events.map((e) => e.eventType);
    expect(eventTypes).toContain(RunEvent.EXECUTION_STARTED);
    expect(eventTypes).toContain(RunEvent.EXECUTION_FINISHED);
  });

  it("skips the checkpoint commit when the run has no branchName", async () => {
    const store: TestStore = {
      run: makeRun({ branchName: null }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

    await svc.runExecution("run-1");

    expect(built.gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("forwards an operator note to the executor agent", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

    await svc.runExecution("run-1", { note: "focus on perf" });

    expect(built.executorAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      expect.objectContaining({ existingBranch: "ai/run-1" }),
      { operatorNote: "focus on perf" },
    );
  });

  it("propagates a PolicyViolationError when the executor touched a protected path, without transitioning state", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    built.executorAgent.run.mockResolvedValue({
      report: makeExecutionReport({ filesChanged: ["secrets/keys.txt"] }),
      prNumber: 42,
    });
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runExecution("run-1")).rejects.toMatchObject({
      rule: "executor_touched_protected_path",
    });
    expect(store.run.state).toBe(RunState.Implementing);
  });

  describe("timeout handling", () => {
    it("records EXECUTION_TIMEOUT, blocks the run, posts a timeout comment, and does not call runReview", async () => {
      const store: TestStore = {
        run: makeRun(),
        artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
        events: [],
      };
      const built = buildDeps(store);
      built.executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));
      const svc = new OrchestratorService(built.deps as never);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

      const result = await svc.runExecution("run-1");

      expect(result.state).toBe(RunState.AIBlocked);
      expect(runReviewSpy).not.toHaveBeenCalled();
      expect(built.linearClient.postComment).toHaveBeenCalledWith(
        "LIN-1",
        expect.stringContaining("timed out after 10 minutes"),
      );

      const eventTypes = store.events.map((e) => e.eventType);
      expect(eventTypes).toContain("EXECUTION_TIMEOUT");
      expect(eventTypes).toContain(RunEvent.BLOCKED);
    });

    it("rethrows any non-timeout error from the executor", async () => {
      const store: TestStore = {
        run: makeRun(),
        artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
        events: [],
      };
      const built = buildDeps(store);
      built.executorAgent.run.mockRejectedValue(new Error("boom"));
      const svc = new OrchestratorService(built.deps as never);

      await expect(svc.runExecution("run-1")).rejects.toThrow("boom");
    });
  });

  describe("stranded execution recovery", () => {
    it("skips the executor and transitions straight to review when an ExecutionReport exists with no later EXECUTION_FINISHED", async () => {
      const reportCreatedAt = new Date("2024-01-01T00:00:10Z");
      const store: TestStore = {
        run: makeRun({ prNumber: 42 }),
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
            id: "e1",
            runId: "run-1",
            eventType: RunEvent.EXECUTION_STARTED,
            source: "orchestrator",
            createdAt: new Date("2024-01-01T00:00:00Z"),
          },
        ],
      };
      const built = buildDeps(store);
      const svc = new OrchestratorService(built.deps as never);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

      await svc.runExecution("run-1");

      expect(built.executorAgent.run).not.toHaveBeenCalled();
      expect(runReviewSpy).toHaveBeenCalledWith("run-1");

      const eventTypes = store.events.map((e) => e.eventType);
      expect(eventTypes).toContain(RunEvent.EXECUTION_FINISHED);
      const finishEvent = store.events.find((e) => e.eventType === RunEvent.EXECUTION_FINISHED);
      expect((finishEvent?.payloadJson as { recovered?: boolean })?.recovered).toBe(true);
    });

    it("runs the executor normally when EXECUTION_FINISHED was already recorded after the report", async () => {
      const store: TestStore = {
        run: makeRun({ prNumber: 42 }),
        artifacts: [
          asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
          asArtifact({
            type: "ExecutionReport",
            version: 1,
            payloadJson: makeExecutionReport(),
            createdAt: new Date("2024-01-01T00:00:10Z"),
          }),
        ],
        events: [
          {
            id: "e1",
            runId: "run-1",
            eventType: RunEvent.EXECUTION_STARTED,
            source: "orchestrator",
            createdAt: new Date("2024-01-01T00:00:00Z"),
          },
          {
            id: "e2",
            runId: "run-1",
            eventType: RunEvent.EXECUTION_FINISHED,
            source: "executor-agent",
            createdAt: new Date("2024-01-01T00:00:20Z"),
          },
        ],
      };
      const built = buildDeps(store);
      const svc = new OrchestratorService(built.deps as never);
      vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

      await svc.runExecution("run-1");

      expect(built.executorAgent.run).toHaveBeenCalledTimes(1);
    });

    it("runs the executor normally when there is no prNumber yet, even if an ExecutionReport exists", async () => {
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
      vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

      await svc.runExecution("run-1");

      expect(built.executorAgent.run).toHaveBeenCalledTimes(1);
    });
  });
});
