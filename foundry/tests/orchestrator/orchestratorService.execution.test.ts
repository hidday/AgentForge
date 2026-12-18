import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import { AgentTimeoutError, PolicyViolationError } from "../../src/utils/errors.js";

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
    workingDirectory: "/tmp/wt",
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

function makeExecutionReport(overrides: Record<string, unknown> = {}) {
  return {
    executionVersion: 1,
    score: 0.9,
    scoreRationale: "good",
    summary: "did the thing",
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    filesChanged: ["src/a.ts"],
    notes: [],
    ...overrides,
  };
}

function buildDeps() {
  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn(),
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
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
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
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: null, blockers: [] }),
  };
  const githubClient = { getPRDiff: vi.fn().mockResolvedValue("diff"), getDefaultBranch: vi.fn().mockResolvedValue("main") };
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
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };
  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const dashboardEmitter = {
    emitStateChanged: vi.fn(),
    emitArtifactCreated: vi.fn(),
    emitRunCreated: vi.fn(),
    emitQuestionsAnswered: vi.fn(),
  };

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
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    logger,
    dashboardEmitter,
  };

  return {
    deps,
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    gitService,
    githubSync,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    logger,
  };
}

/** Simulates persistence: update()/updateState() accumulate onto a tracked run row. */
function trackRun(runRepo: ReturnType<typeof buildDeps>["runRepo"], initial: Run) {
  let currentRun = initial;
  runRepo.findById.mockImplementation(() => Promise.resolve(currentRun));
  runRepo.update.mockImplementation((_id: string, data: Partial<Run>) => {
    currentRun = { ...currentRun, ...data };
    return Promise.resolve(currentRun);
  });
  runRepo.updateState.mockImplementation((_id: string, state: RunState) => {
    currentRun = { ...currentRun, state };
    return Promise.resolve(currentRun);
  });
  return () => currentRun;
}

describe("OrchestratorService.runExecution", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws a PolicyViolationError when the run is not in Implementing state", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Todo }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("recovers a stranded execution (ExecutionReport exists, EXECUTION_FINISHED never recorded) without re-running the executor", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, prNumber: 42 }));
    const reportCreatedAt = new Date("2024-01-01T00:05:00Z");
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ payloadJson: makePlan() }));
      if (type === "ExecutionReport") {
        return Promise.resolve(
          makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport(), createdAt: reportCreatedAt }),
        );
      }
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: RunEvent.EXECUTION_STARTED,
        source: "orchestrator",
        payloadJson: {},
        createdAt: new Date("2024-01-01T00:00:00Z"),
      },
    ]);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    expect(executorAgent.run).not.toHaveBeenCalled();
    const finishedEvent = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.EXECUTION_FINISHED,
    );
    expect(finishedEvent).toBeDefined();
    expect((finishedEvent![0] as { payloadJson: { recovered: boolean } }).payloadJson.recovered).toBe(true);
  });

  it("does NOT treat the report as stranded when EXECUTION_FINISHED was already recorded after it", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, prNumber: 42 }));
    const reportCreatedAt = new Date("2024-01-01T00:05:00Z");
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ payloadJson: makePlan() }));
      if (type === "ExecutionReport") {
        return Promise.resolve(
          makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport(), createdAt: reportCreatedAt }),
        );
      }
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: RunEvent.EXECUTION_FINISHED,
        source: "orchestrator",
        payloadJson: {},
        createdAt: new Date("2024-01-01T00:10:00Z"),
      },
    ]);
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    expect(executorAgent.run).toHaveBeenCalled();
  });

  it("commits a WIP checkpoint before invoking the executor when the run has a branch", async () => {
    const { deps, runRepo, artifactRepo, gitService, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/wt", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/wt",
      "ai/run-1",
      expect.stringContaining("checkpoint"),
    );
  });

  it("pauses the run with BLOCKED when the executor agent times out", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, linearClient, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 600_000));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runExecution("run-1");

    expect(result.state).toBe(RunState.AIBlocked);
    const timeoutEvent = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "EXECUTION_TIMEOUT",
    );
    expect(timeoutEvent).toBeDefined();
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("timed out after 10 minutes"),
    );
  });

  it("re-throws non-timeout errors from the executor agent", async () => {
    const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    executorAgent.run.mockRejectedValue(new Error("boom"));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow("boom");
  });

  it("throws a PolicyViolationError when the executor touches a protected path", async () => {
    const { deps, runRepo, artifactRepo, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    executorAgent.run.mockResolvedValue({
      report: makeExecutionReport({ filesChanged: ["secrets/key.pem"] }),
      prNumber: 42,
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("formats the execution report comment with a collapsed file list (>8 files), notes, and a skipped-check icon", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    executorAgent.run.mockResolvedValue({
      report: makeExecutionReport({
        filesChanged: manyFiles,
        notes: ["Watch out for flaky test X"],
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "skip", details: "not run" },
          tests: { status: "fail", details: "1 failing" },
        },
      }),
      prNumber: 5,
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )![1] as string;
    expect(comment).toContain("<details>");
    expect(comment).toContain("Files changed (9)");
    expect(comment).toContain("### Notes");
    expect(comment).toContain("Watch out for flaky test X");
    expect(comment).toContain(":heavy_minus_sign: **Typecheck**");
    expect(comment).toContain(":x: **Tests**");
    expect(comment).toContain(":white_check_mark: **Lint**");
  });

  it("on success, records prNumber/runtime, transitions to AIReview, and calls runReview", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.Implementing, branchName: "ai/run-1" }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    executorAgent.run.mockResolvedValue({ report: makeExecutionReport(), prNumber: 99 });
    const svc = new OrchestratorService(deps as never);
    const reviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    expect(runRepo.update).toHaveBeenCalledWith(
      "run-1",
      expect.objectContaining({ prNumber: 99, executorRuntime: "claude-code" }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Execution Report"));
    expect(reviewSpy).toHaveBeenCalledWith("run-1");
  });
});

describe("OrchestratorService.runReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws a PolicyViolationError when there is no PR number", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AIReview, prNumber: null }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "ExecutionReport" ? Promise.resolve(makeArtifact({ payloadJson: makeExecutionReport() })) : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("on changes_requested: posts review findings to GitHub, comments on Linear, and calls runRemediation", async () => {
    const { deps, runRepo, artifactRepo, reviewerAgent, githubSync, linearClient } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AIReview, prNumber: 7 }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "ExecutionReport" || type === "Plan"
        ? Promise.resolve(makeArtifact({ payloadJson: type === "Plan" ? makePlan() : makeExecutionReport() }))
        : Promise.resolve(null),
    );
    const findings = [{ id: "f1", severity: "major", title: "bad", details: "d", file: "a.ts" }];
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "changes_requested", summary: "fix it", findings });
    githubSync.postReviewFindings.mockResolvedValue(new Map([["f1", 101]]));
    const svc = new OrchestratorService(deps as never);
    const remediationSpy = vi
      .spyOn(svc, "runRemediation")
      .mockResolvedValue(makeRun({ state: RunState.AddressingReview }));

    await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      7,
      findings,
      "changes_requested",
    );
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Changes Requested"));
    expect(remediationSpy).toHaveBeenCalledWith("run-1", { f1: 101 });
  });

  it("on approved: skips posting findings and marks the run ready", async () => {
    const { deps, runRepo, artifactRepo, reviewerAgent, githubSync } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AIReview, prNumber: 7 }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "ExecutionReport" || type === "Plan"
        ? Promise.resolve(makeArtifact({ payloadJson: type === "Plan" ? makePlan() : makeExecutionReport() }))
        : Promise.resolve(null),
    );
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "great", findings: [] });
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    const result = await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });
});

describe("OrchestratorService.runRemediation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws a PolicyViolationError when the run is not AddressingReview", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AIReview }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Review"
        ? Promise.resolve(makeArtifact({ type: "Review", payloadJson: { overallVerdict: "changes_requested", findings: [{ id: "f1" }] } }))
        : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("throws a PolicyViolationError when the review has no findings", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AddressingReview }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Review"
        ? Promise.resolve(makeArtifact({ type: "Review", payloadJson: { overallVerdict: "changes_requested", findings: [] } }))
        : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("skips git operations and GitHub sync when the run has no branchName/prNumber", async () => {
    const { deps, runRepo, artifactRepo, gitService, githubSync, remediationAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AddressingReview, branchName: null, prNumber: null }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type: "Review", payloadJson: { overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "major" }] } }),
        );
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      return Promise.resolve(null);
    });
    remediationAgent.run.mockResolvedValue({
      executionReport: makeExecutionReport({ executionVersion: 2 }),
      resolution: [{ findingId: "f1", status: "fixed", action: "did x", rationale: "because" }],
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    await svc.runRemediation("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
    expect(githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });

  it("commits, pushes, and syncs GitHub when the run has a branch and PR", async () => {
    const { deps, runRepo, artifactRepo, gitService, githubSync, remediationAgent } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AddressingReview, branchName: "ai/run-1", prNumber: 7 }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type: "Review", payloadJson: { overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "major" }] } }),
        );
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      return Promise.resolve(null);
    });
    const resolution = [{ findingId: "f1", status: "fixed", action: "did x", rationale: "because" }];
    remediationAgent.run.mockResolvedValue({
      executionReport: makeExecutionReport({ executionVersion: 2 }),
      resolution,
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    await svc.runRemediation("run-1", { f1: 55 });

    expect(gitService.commitAndPush).toHaveBeenCalledWith("/tmp/wt", "ai/run-1", expect.stringContaining("Remediation"));
    expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith(
      "test-repo",
      7,
      expect.objectContaining({ executionVersion: 2 }),
    );
    expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith("test-repo", 7, resolution, { f1: 55 });
  });
});

describe("OrchestratorService.markReady", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws via policy when there is no execution report", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AIReview, prNumber: 7 }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("posts the completion comment when all policy checks pass", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    trackRun(runRepo, makeRun({ state: RunState.AIReview, prNumber: 7 }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve(makeArtifact({ type: "Review", payloadJson: { overallVerdict: "approved", findings: [] } }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);

    await svc.markReady("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Ready for Human Review"),
    );
  });
});
