import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, RunEvent as RunEventRecord } from "../../src/domain/types.js";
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
    summary: "Implemented the feature",
    filesChanged: ["src/foo.ts"],
    commits: [],
    checks: {
      lint: { status: "pass" },
      typecheck: { status: "pass" },
      tests: { status: "pass" },
    },
    notes: [],
    ...overrides,
  } as ExecutionReport;
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function makeEvent(overrides: Partial<RunEventRecord> = {}): RunEventRecord {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: RunEvent.EXECUTION_STARTED,
    source: "orchestrator",
    payloadJson: {},
    createdAt: new Date(),
    ...overrides,
  };
}

function repoEntry() {
  return {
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
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1-test-issue",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn() };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(repoEntry()),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/repo"),
    validateWorkingDirectory: vi.fn().mockReturnValue(undefined),
    getRepoByName: vi.fn().mockReturnValue(repoEntry()),
    getDefaultRepo: vi.fn().mockReturnValue(repoEntry()),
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
  const reviewerAgent = {
    run: vi.fn().mockResolvedValue({ overallVerdict: "approved", summary: "LGTM", findings: [] }),
  };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-test1234" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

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
    executorAgent,
    reviewerAgent,
    gitService,
  };
}

describe("OrchestratorService.approvePlan", () => {
  it("records the approved plan version and transitions to Implementing", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: null });
    const plan = makePlan({ planVersion: 2 });
    const approvedRun = makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: 2 });
    const implementingRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });

    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(approvedRun);
    runRepo.updateState.mockResolvedValue(implementingRun);

    const result = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 2 });
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Plan v2 approved"),
    );
    expect(result.state).toBe(RunState.Implementing);
  });

  it("includes the operator note in the approval comment when provided", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const plan = makePlan({ planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Implementing }));

    await svc.approvePlan("run-1", { note: "Please use the new API" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Please use the new API"),
    );
  });

  it("throws when no Plan artifact exists", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runExecution", () => {
  it("happy path: runs the executor, records the PR, and proceeds to review", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const implementingRun = makeRun({ state: RunState.Implementing });
    const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 42 });
    const readyRun = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 });
    const plan = makePlan();
    const report = makeExecutionReport();

    runRepo.findById.mockResolvedValueOnce(implementingRun).mockResolvedValue(aiReviewRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type, payloadJson: report }));
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type, payloadJson: { overallVerdict: "approved", summary: "LGTM", findings: [] } }),
        );
      return Promise.resolve(null);
    });
    runRepo.update
      .mockResolvedValueOnce({ ...implementingRun, prNumber: 42 })
      .mockResolvedValueOnce({ ...aiReviewRun, reviewerRuntime: "codex" });
    runRepo.updateState.mockResolvedValueOnce(aiReviewRun).mockResolvedValueOnce(readyRun);
    executorAgent.run.mockResolvedValue({ report, prNumber: 42 });
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "LGTM", findings: [] });

    const result = await svc.runExecution("run-1");

    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      { existingBranch: "ai/run-1", existingPR: null },
      undefined,
    );
    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ prNumber: 42, executorRuntime: "claude-code" }),
    );
    expect(linearClient.postComment).toHaveBeenCalled();
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("passes the operator note through to the executor agent", async () => {
    const { deps, runRepo, artifactRepo, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const implementingRun = makeRun({ state: RunState.Implementing });
    const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 7 });
    const readyRun = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 7 });
    const plan = makePlan();
    const report = makeExecutionReport();

    runRepo.findById.mockResolvedValueOnce(implementingRun).mockResolvedValue(aiReviewRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type, payloadJson: report }));
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type, payloadJson: { overallVerdict: "approved", summary: "ok", findings: [] } }),
        );
      return Promise.resolve(null);
    });
    runRepo.update
      .mockResolvedValueOnce({ ...implementingRun, prNumber: 7 })
      .mockResolvedValueOnce({ ...aiReviewRun, reviewerRuntime: "codex" });
    runRepo.updateState.mockResolvedValueOnce(aiReviewRun).mockResolvedValueOnce(readyRun);
    executorAgent.run.mockResolvedValue({ report, prNumber: 7 });
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    await svc.runExecution("run-1", { note: "focus on perf" });

    expect(executorAgent.run).toHaveBeenCalledWith(
      plan,
      expect.anything(),
      "run-1",
      expect.anything(),
      { operatorNote: "focus on perf" },
    );
  });

  it("recovers a stranded execution when an ExecutionReport exists but EXECUTION_FINISHED never fired, skipping the executor", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const implementingRun = makeRun({ state: RunState.Implementing, prNumber: 99 });
    const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 99 });
    const readyRun = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 99 });
    const plan = makePlan();
    const report = makeExecutionReport();
    const reportArtifact = makeArtifact({
      type: "ExecutionReport",
      payloadJson: report,
      createdAt: new Date("2024-01-02T00:00:00Z"),
    });

    runRepo.findById.mockResolvedValueOnce(implementingRun).mockResolvedValue(aiReviewRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "ExecutionReport") return Promise.resolve(reportArtifact);
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type, payloadJson: { overallVerdict: "approved", summary: "ok", findings: [] } }),
        );
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      makeEvent({
        eventType: RunEvent.EXECUTION_STARTED,
        createdAt: new Date("2024-01-01T00:00:00Z"),
      }),
    ]);
    runRepo.update.mockResolvedValue({ ...aiReviewRun, reviewerRuntime: "codex" });
    runRepo.updateState.mockResolvedValueOnce(aiReviewRun).mockResolvedValueOnce(readyRun);
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    const result = await svc.runExecution("run-1");

    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: RunEvent.EXECUTION_FINISHED, payloadJson: expect.objectContaining({ recovered: true }) }),
    );
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("blocks the run and posts a comment when the executor times out", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent, eventRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const implementingRun = makeRun({ state: RunState.Implementing });
    const blockedRun = makeRun({ state: RunState.AIBlocked });
    const plan = makePlan();

    runRepo.findById.mockResolvedValue(implementingRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    runRepo.updateState.mockResolvedValue(blockedRun);
    executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));

    const result = await svc.runExecution("run-1");

    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "EXECUTION_TIMEOUT" }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("timed out"),
    );
    expect(result.state).toBe(RunState.AIBlocked);
  });

  it("re-throws non-timeout errors from the executor agent", async () => {
    const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const implementingRun = makeRun({ state: RunState.Implementing });
    const plan = makePlan();
    runRepo.findById.mockResolvedValue(implementingRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    executorAgent.run.mockRejectedValue(new Error("boom"));

    await expect(svc.runExecution("run-1")).rejects.toThrow("boom");
  });

  it("throws a PolicyViolationError when the run is not in the Implementing state", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Planning, approvedPlanVersion: 1 }));
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() })) : Promise.resolve(null),
    );

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("does not commit/push a WIP checkpoint when the run has no branchName yet", async () => {
    const { deps, runRepo, artifactRepo, gitService, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const implementingRun = makeRun({ state: RunState.Implementing, branchName: null });
    const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 1, branchName: null });
    const readyRun = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 1, branchName: null });
    const plan = makePlan();
    const report = makeExecutionReport();
    runRepo.findById.mockResolvedValueOnce(implementingRun).mockResolvedValue(aiReviewRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type, payloadJson: report }));
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type, payloadJson: { overallVerdict: "approved", summary: "ok", findings: [] } }),
        );
      return Promise.resolve(null);
    });
    runRepo.update
      .mockResolvedValueOnce({ ...implementingRun, prNumber: 1 })
      .mockResolvedValueOnce({ ...aiReviewRun, reviewerRuntime: "codex" });
    runRepo.updateState.mockResolvedValueOnce(aiReviewRun).mockResolvedValueOnce(readyRun);
    executorAgent.run.mockResolvedValue({ report, prNumber: 1 });
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    await svc.runExecution("run-1");

    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });
});
