import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/lin-1",
    prNumber: null,
    state: RunState.AwaitingPlanApproval,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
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

function makePlanReview(overrides: Partial<PlanReview> = {}): PlanReview {
  return {
    reviewId: "plan-review-1",
    summary: "Looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeArtifact(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    version: 1,
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function buildDeps(overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn().mockResolvedValue(makeRun()),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) =>
      Promise.resolve(makeRun({ state })),
    ),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) =>
      Promise.resolve(makeRun(data)),
    ),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: makePlan() }));
      }
      if (type === "PlanReview") {
        return Promise.resolve(
          makeArtifact({ type: "PlanReview", payloadJson: makePlanReview() }),
        );
      }
      return Promise.resolve(null);
    }),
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
  };

  const githubClient = { getPRDiff: vi.fn() };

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
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn().mockResolvedValue(makePlanReview()) };
  const planReviserAgent = {
    run: vi.fn().mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "plan-review-1",
        dispositions: [{ findingId: "f1", status: "accepted", rationale: "good point" }],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    }),
  };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };

  const gitService = {
    setupRunWorktree: vi.fn().mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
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
      distillationAgent,
      logger,
      dashboardEmitter,
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    planReviewerAgent,
    planReviserAgent,
    distillationAgent,
    gitService,
    logger,
    dashboardEmitter,
  };
}

describe("OrchestratorService.runManualReReview", () => {
  it("records RE_REVIEW_REQUESTED and returns to AwaitingPlanApproval when reviewer approves", async () => {
    const { deps, runRepo, eventRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    const run = await svc.runManualReReview("run-1");

    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: RunEvent.RE_REVIEW_REQUESTED }),
    );
    expect(run.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("still returns to AwaitingPlanApproval (not auto-chaining) when reviewer requests changes", async () => {
    const { deps, planReviewerAgent } = buildDeps();
    planReviewerAgent.run.mockResolvedValue(
      makePlanReview({ overallVerdict: "changes_requested", findings: [] }),
    );
    const svc = new OrchestratorService(deps as never);

    const run = await svc.runManualReReview("run-1");

    expect(run.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("passes the operator note through to the plan reviewer agent", async () => {
    const { deps, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await svc.runManualReReview("run-1", { note: "please double-check auth" });

    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "please double-check auth" },
    );
  });

  it("throws when there is no plan artifact for the run", async () => {
    const { deps, artifactRepo } = buildDeps();
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("skips revision and stays in AwaitingPlanApproval when reviewer approves", async () => {
    const { deps, planReviserAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const run = await svc.runManualPlanRevision("run-1");

    expect(planReviserAgent.run).not.toHaveBeenCalled();
    expect(run.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("runs plan revision when reviewer requests changes", async () => {
    const { deps, runRepo, planReviewerAgent, planReviserAgent, linearClient } = buildDeps();
    planReviewerAgent.run.mockResolvedValue(
      makePlanReview({
        overallVerdict: "changes_requested",
        findings: [
          { id: "f1", severity: "important", type: "gap", title: "t", details: "d" },
        ],
      }),
    );
    // First requireRun() is runManualPlanRevision's own; the second is the
    // nested requireRun() inside runPlanRevision, which must observe the
    // PlanRevision state that the PLAN_REVIEW_CHANGES_REQUESTED transition
    // already persisted.
    runRepo.findById
      .mockReset()
      .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }))
      .mockResolvedValue(makeRun({ state: RunState.PlanRevision }));
    // runPlanRevision reassigns `run` from runRepo.update() before transitioning;
    // that update only patches planVersion, so the mock must preserve the
    // PlanRevision state rather than resetting to buildDeps' default.
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.PlanRevision, planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const run = await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "tighten scope" },
    );
    expect(linearClient.postComment).toHaveBeenCalled();
    expect(run.state).toBe(RunState.AwaitingPlanApproval);
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("records the approved plan version and transitions to Implementing", async () => {
    const { deps, runRepo, linearClient } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    const run = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 1 });
    expect(run.state).toBe(RunState.Implementing);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("approved. Starting implementation"),
    );
  });

  it("includes the operator note in the Linear comment when provided", async () => {
    const { deps, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await svc.approvePlan("run-1", { note: "ship it" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("ship it"),
    );
  });

  it("throws when there is no plan artifact", async () => {
    const { deps, artifactRepo } = buildDeps();
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("runs distillation, transitions to Done, and posts a completion comment", async () => {
    const { deps, runRepo, distillationAgent, linearClient, gitService } = buildDeps();
    const readyRun = makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/worktree" });
    runRepo.findById.mockResolvedValue(readyRun);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done, workingDirectory: "/tmp/worktree" }));
    const svc = new OrchestratorService(deps as never);

    const run = await svc.approveHumanReview("run-1");

    expect(distillationAgent.run).toHaveBeenCalledWith("run-1", readyRun);
    expect(run.state).toBe(RunState.Done);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Done"),
    );
    // Done is a terminal state, so the worktree cleanup path runs.
    expect(gitService.removeWorktree).toHaveBeenCalled();
  });

  it("treats a distillation failure as best-effort and still completes the run", async () => {
    const { deps, runRepo, distillationAgent } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
    distillationAgent.run.mockRejectedValue(new Error("distillation exploded"));
    const svc = new OrchestratorService(deps as never);

    const run = await svc.approveHumanReview("run-1");

    expect(run.state).toBe(RunState.Done);
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan, updates planVersion, and posts the revision comment", async () => {
    const { deps, runRepo, linearClient } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanRevision }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.PlanRevision, planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const run = await svc.runPlanRevision("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(run.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalled();
  });
});
