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
    linearIssueIdentifier: "ENG-1",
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
    summary: "Plan",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
    testPlan: "Run tests",
    confidence: 0.9,
    ...overrides,
  };
}

function makePlanReview(overrides: Partial<PlanReview> = {}): PlanReview {
  return { reviewId: "pr-1", summary: "ok", findings: [], overallVerdict: "approved", ...overrides };
}

function buildDeps() {
  const runRepo = { findActiveByIssueId: vi.fn(), findById: vi.fn(), findAll: vi.fn(), create: vi.fn(), findByIssueId: vi.fn(), update: vi.fn(), updateState: vi.fn() };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }), findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({ id: "LIN-1", title: "T", description: "D", branchName: "ai/lin-1", labels: [], priority: 1 }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
  };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue({ name: "test-repo", defaultBranch: "main", allowedPaths: [], protectedPaths: [], constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] } }),
    getDefaultRepo: vi.fn(),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };

  return {
    deps: {
      runRepo,
      artifactRepo,
      eventRepo,
      linearClient,
      githubClient: { getDefaultBranch: vi.fn().mockResolvedValue("main"), getPRDiff: vi.fn() },
      gitService: { setupRunWorktree: vi.fn(), assertBranch: vi.fn(), commitAndPush: vi.fn(), removeWorktree: vi.fn().mockResolvedValue(undefined), resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree") },
      repoRegistry,
      linearSync: { syncState: vi.fn().mockResolvedValue(undefined) },
      githubSync: { syncState: vi.fn().mockResolvedValue(undefined), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() },
      plannerAgent: { run: vi.fn() },
      planReviewerAgent,
      planReviserAgent: { run: vi.fn() },
      executorAgent: { run: vi.fn() },
      reviewerAgent: { run: vi.fn() },
      remediationAgent: { run: vi.fn() },
      distillationAgent,
      logger,
    },
    runRepo,
    artifactRepo,
    linearClient,
    planReviewerAgent,
    distillationAgent,
    logger,
  };
}

describe("OrchestratorService.runManualReReview", () => {
  it("re-reviews the plan and returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview({ overallVerdict: "approved" }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
      .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1", { note: "double check" });

    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "double check" },
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("still returns to AwaitingPlanApproval (not auto-chaining into revision) when the reviewer requests changes", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(
      makePlanReview({ overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "nit", type: "x", title: "t", details: "d" }] }),
    );
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
      .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("throws when there is no plan artifact for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockResolvedValue(null);
    runRepo.updateState.mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("records approval and skips revision when the reviewer approves as-is", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent, logger } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview({ overallVerdict: "approved" }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
      .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ verdict: "approved" }),
      "Manual plan revision: reviewer approved, no revision needed",
    );
  });

  it("delegates to runPlanRevision when the reviewer requests changes", async () => {
    const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    const review = makePlanReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important", type: "gap", title: "t", details: "d" }],
    });
    planReviewerAgent.run.mockResolvedValue(review);
    runRepo.updateState.mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }));
    const svc = new OrchestratorService(deps as never);
    const revisedRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(revisedRun);

    const result = await svc.runManualPlanRevision("run-1", { note: "be more specific" });

    expect(runPlanRevisionSpy).toHaveBeenCalledWith("run-1", { note: "be more specific" });
    expect(result).toBe(revisedRun);
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("runs distillation, transitions to Done, and posts the completion comment", async () => {
    const { deps, runRepo, linearClient, distillationAgent, logger } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(distillationAgent.run).toHaveBeenCalledWith("run-1", run);
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Run is **Done**"));
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ runId: "run-1" }), "Human review approved, run complete");
    expect(result.state).toBe(RunState.Done);
  });

  it("treats a distillation failure as best-effort: logs a warning and still completes the run", async () => {
    const { deps, runRepo, distillationAgent, logger } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.findById.mockResolvedValue(run);
    distillationAgent.run.mockRejectedValue(new Error("distillation backend unavailable"));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distillation backend unavailable" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
    expect(result.state).toBe(RunState.Done);
  });

  it("completes the run even when no distillation agent is configured", async () => {
    const { deps, runRepo } = buildDeps();
    const depsWithoutDistillation = { ...deps, distillationAgent: undefined };
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    const svc = new OrchestratorService(depsWithoutDistillation as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
  });
});
