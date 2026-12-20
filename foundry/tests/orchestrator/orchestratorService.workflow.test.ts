import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";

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
    state: RunState.Planning,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/worktree",
    latestArtifactVersion: 0,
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

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "good",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "ok",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildDeps(overrides: Record<string, unknown> = {}) {
  // `current` tracks the run's state across findById/update/updateState calls
  // within a single test, so a transitionAndRecord() call mid-flow sees the
  // state actually left by the previous mocked repo call rather than a
  // freshly-defaulted Run.
  let current: Run = makeRun();
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve(current)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn().mockImplementation((_id: string, patch: Partial<Run>) => {
      current = { ...current, ...patch };
      return Promise.resolve(current);
    }),
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) => {
      current = { ...current, state };
      return Promise.resolve(current);
    }),
    findByIssueId: vi.fn(),
    /** Test helper: seed the run both findById and update/updateState operate on. */
    __setCurrent: (run: Run) => {
      current = run;
    },
  };
  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "desc",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };
  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff --git a/x b/x"),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };
  const gitService = {
    setupRunWorktree: vi.fn().mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/main-repo"),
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
    getDefaultRepo: vi.fn(),
  };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };
  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlan()) };
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({ reviewId: "pr-1", overallVerdict: "approved", summary: "ok", findings: [] }),
  };
  const planReviserAgent = {
    run: vi.fn().mockResolvedValue({
      revision: { originalPlanVersion: 1, revisedPlanVersion: 2, reviewId: "pr-1", dispositions: [] },
      revisedPlan: makePlan({ planVersion: 2 }),
    }),
  };
  const executorAgent = {
    run: vi.fn().mockResolvedValue({ report: makeExecutionReport(), prNumber: 42 }),
  };
  const reviewerAgent = { run: vi.fn().mockResolvedValue(makeReview()) };
  const remediationAgent = {
    run: vi.fn().mockResolvedValue({
      reviewId: "rev-1",
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed", rationale: "ok" }],
      readyForHumanReview: true,
      executionReport: makeExecutionReport({ executionVersion: 2, score: 0.95 }),
    }),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const dashboardEmitter = { emitStateChanged: vi.fn(), emitArtifactCreated: vi.fn(), emitRunCreated: vi.fn(), emitQuestionsAnswered: vi.fn() };

  return {
    deps: {
      runRepo, artifactRepo, eventRepo, linearClient, githubClient, gitService, repoRegistry,
      linearSync, githubSync, plannerAgent, planReviewerAgent, planReviserAgent, executorAgent,
      reviewerAgent, remediationAgent, logger, dashboardEmitter,
      ...overrides,
    },
    runRepo, artifactRepo, eventRepo, linearClient, githubClient, gitService, githubSync, linearSync,
    plannerAgent, planReviewerAgent, planReviserAgent, executorAgent, reviewerAgent, remediationAgent,
    logger, dashboardEmitter,
  };
}

describe("OrchestratorService.runPlanReview", () => {
  it("throws when no Plan artifact exists", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.PlanReview }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("on approval, transitions PLAN_REVIEW_APPROVED and posts the plan comment without revising", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
    const svc = new OrchestratorService(deps as never);
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision");

    await svc.runPlanReview("run-1");

    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI plan review: approved"),
    );
    expect(runPlanRevisionSpy).not.toHaveBeenCalled();
  });

  it("on changes requested, transitions and delegates to runPlanRevision", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent, linearClient } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [{ id: "f1", severity: "blocker", type: "bug", title: "t", details: "d" }],
    } as PlanReview);
    const svc = new OrchestratorService(deps as never);
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(makeRun());

    await svc.runPlanReview("run-1");

    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.PlanRevision);
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Changes Requested"));
    expect(runPlanRevisionSpy).toHaveBeenCalledWith("run-1");
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("passes the operator note through to the plan reviser agent when given", async () => {
    const { deps, runRepo, planReviserAgent } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.PlanRevision }));
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision("run-1", { note: "please simplify" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      undefined,
      undefined,
      expect.objectContaining({ issue: expect.anything(), repo: expect.anything() }),
      "run-1",
      { operatorNote: "please simplify" },
    );
  });

  it("passes undefined options when no note is given", async () => {
    const { deps, runRepo, planReviserAgent } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.PlanRevision }));
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision("run-1");

    expect(planReviserAgent.run).toHaveBeenLastCalledWith(
      undefined,
      undefined,
      expect.objectContaining({ issue: expect.anything(), repo: expect.anything() }),
      "run-1",
      undefined,
    );
  });

  it("updates the plan version, transitions to PLAN_REVISED, and posts combined plan+disposition comment", async () => {
    const { deps, runRepo, linearClient } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.PlanRevision }));
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Revised after AI review"),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("Plan Revision Dispositions"),
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("throws when there is no Plan artifact", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("sets approvedPlanVersion, transitions to Implementing, and posts a plain approval comment", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ type: "Plan", payloadJson: makePlan({ planVersion: 3 }) }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 3 });
    expect(result.state).toBe(RunState.Implementing);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      expect.anything(),
      "Plan v3 approved. Starting implementation...",
    );
  });

  it("includes the operator note in the approval comment when provided", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    runRepo.__setCurrent(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ type: "Plan", payloadJson: makePlan({ planVersion: 3 }) }));
    const svc = new OrchestratorService(deps as never);

    await svc.approvePlan("run-1", { note: "ship it fast" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("ship it fast"),
    );
  });
});

describe("OrchestratorService.runExecution", () => {
  it("runs the executor, updates prNumber, transitions EXECUTION_FINISHED, and delegates to runReview", async () => {
    const { deps, runRepo, artifactRepo, executorAgent, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      Promise.resolve(type === "Plan" ? makeArtifact({ type: "Plan", payloadJson: makePlan() }) : null),
    );
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    await svc.runExecution("run-1");

    expect(executorAgent.run).toHaveBeenCalled();
    expect(runRepo.update).toHaveBeenCalledWith("run-1", { prNumber: 42, executorRuntime: "claude-code" });
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AIReview);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("Execution Report"),
    );
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("commits a WIP checkpoint before executing when the run has a branch", async () => {
    const { deps, runRepo, artifactRepo, gitService } = buildDeps();
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, branchName: "ai/run-1" });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      Promise.resolve(type === "Plan" ? makeArtifact({ type: "Plan", payloadJson: makePlan() }) : null),
    );
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    await svc.runExecution("run-1");

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/run-1",
      expect.stringContaining("checkpoint"),
    );
  });

  it("recovers a stranded execution (report exists, EXECUTION_FINISHED never recorded) without re-running the executor", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, executorAgent } = buildDeps();
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, prNumber: 42 });
    runRepo.__setCurrent(run);
    const reportCreatedAt = new Date("2026-01-01T00:10:00Z");
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      if (type === "ExecutionReport") {
        return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport(), createdAt: reportCreatedAt }));
      }
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: RunEvent.EXECUTION_STARTED, source: "orchestrator", payloadJson: {}, createdAt: new Date("2026-01-01T00:00:00Z") },
    ]);
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    await svc.runExecution("run-1");

    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AIReview);
    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("does not recover when EXECUTION_FINISHED already fired after the report was created", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, executorAgent } = buildDeps();
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, prNumber: 42 });
    runRepo.__setCurrent(run);
    const reportCreatedAt = new Date("2026-01-01T00:10:00Z");
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      if (type === "ExecutionReport") {
        return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport(), createdAt: reportCreatedAt }));
      }
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: RunEvent.EXECUTION_STARTED, source: "orchestrator", payloadJson: {}, createdAt: new Date("2026-01-01T00:00:00Z") },
      { id: "e2", runId: "run-1", eventType: RunEvent.EXECUTION_FINISHED, source: "orchestrator", payloadJson: {}, createdAt: new Date("2026-01-01T00:20:00Z") },
    ]);
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    await svc.runExecution("run-1");

    expect(executorAgent.run).toHaveBeenCalled();
  });

  it("on AgentTimeoutError, records EXECUTION_TIMEOUT, transitions BLOCKED, and does not call runReview", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, linearClient } = buildDeps();
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      Promise.resolve(type === "Plan" ? makeArtifact({ type: "Plan", payloadJson: makePlan() }) : null),
    );
    const executorAgent = { run: vi.fn().mockRejectedValue(new AgentTimeoutError("executor", 600_000)) };
    const svc = new OrchestratorService({ ...deps, executorAgent } as never);
    const runReviewSpy = vi.spyOn(svc, "runReview");

    const result = await svc.runExecution("run-1");

    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", eventType: "EXECUTION_TIMEOUT" }),
    );
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AIBlocked);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining("Executor timed out"),
    );
    expect(runReviewSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.AIBlocked);
  });

  it("rethrows a non-timeout executor error", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      Promise.resolve(type === "Plan" ? makeArtifact({ type: "Plan", payloadJson: makePlan() }) : null),
    );
    const executorAgent = { run: vi.fn().mockRejectedValue(new Error("unexpected crash")) };
    const svc = new OrchestratorService({ ...deps, executorAgent } as never);

    await expect(svc.runExecution("run-1")).rejects.toThrow("unexpected crash");
  });
});

describe("OrchestratorService.runReview", () => {
  it("on changes_requested with a PR and findings, posts review findings and delegates to runRemediation with the comment map", async () => {
    const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
    const run = makeRun({ state: RunState.AIReview, prNumber: 42 });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue(
      makeReview({
        overallVerdict: "changes_requested",
        findings: [{ id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" }],
      }),
    );
    githubSync.postReviewFindings.mockResolvedValue(new Map([["f1", 501]]));
    const svc = new OrchestratorService(deps as never);
    const runRemediationSpy = vi.spyOn(svc, "runRemediation").mockResolvedValue(makeRun());

    await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).toHaveBeenCalledWith("test-repo", 42, expect.any(Array), "changes_requested");
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AddressingReview);
    expect(runRemediationSpy).toHaveBeenCalledWith("run-1", { f1: 501 });
  });

  it("on approved verdict, transitions REVIEW_APPROVED and delegates to markReady", async () => {
    const { deps, runRepo, artifactRepo, reviewerAgent } = buildDeps();
    const run = makeRun({ state: RunState.AIReview, prNumber: 42 });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved" }));
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(makeRun());

    await svc.runReview("run-1");

    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.ReadyForHumanReview);
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
  });

  it("does not post review findings when the review has none, even with a PR present", async () => {
    const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
    const run = makeRun({ state: RunState.AIReview, prNumber: 42 });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "changes_requested", findings: [] }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runRemediation").mockResolvedValue(makeRun());

    await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
  });

  it("throws (via the policy engine) when attempting to review a run with no PR number", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const run = makeRun({ state: RunState.AIReview, prNumber: null });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      Promise.resolve(type === "ExecutionReport" ? makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }) : null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow("Cannot review without an existing PR");
  });
});

describe("OrchestratorService.runRemediation", () => {
  it("runs remediation, commits, posts comments and PR updates, then transitions to ready and calls markReady", async () => {
    const { deps, runRepo, artifactRepo, gitService, linearClient, githubSync, remediationAgent } = buildDeps();
    const run = makeRun({ state: RunState.AddressingReview, prNumber: 42, branchName: "ai/run-1" });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve(makeArtifact({ type: "Review", payloadJson: makeReview({ overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" }] }) }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(makeRun());

    await svc.runRemediation("run-1", { f1: 501 });

    expect(remediationAgent.run).toHaveBeenCalled();
    expect(gitService.commitAndPush).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1", expect.stringContaining("Remediation"));
    expect(runRepo.update).toHaveBeenCalledWith("run-1", { remediationRuntime: "claude-code" });
    expect(linearClient.postComment).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("Execution Report"));
    expect(linearClient.postComment).toHaveBeenCalledWith(expect.anything(), expect.stringContaining("Remediation Summary"));
    expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith("test-repo", 42, expect.any(Object));
    expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith("test-repo", 42, expect.any(Array), { f1: 501 });
    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.ReadyForHumanReview);
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
  });

  it("skips GitHub PR updates when there is no PR number", async () => {
    const { deps, runRepo, artifactRepo, githubSync } = buildDeps();
    const run = makeRun({ state: RunState.AddressingReview, prNumber: null, branchName: null });
    runRepo.__setCurrent(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve(makeArtifact({ type: "Review", payloadJson: makeReview({ overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" }] }) }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type: "ExecutionReport", payloadJson: makeExecutionReport() }));
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun());

    await svc.runRemediation("run-1");

    expect(githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });
});
