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
    linearIssueDescription: "Desc",
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/lin-1",
    prNumber: null,
    state: RunState.Todo,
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
  return {
    reviewId: "pr-1",
    summary: "Looks fine",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeRepoEntry() {
  return {
    name: "test-repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
  };
}

function makeIssue() {
  return {
    id: "LIN-1",
    identifier: "ENG-1",
    title: "Add feature",
    description: "Do the thing",
    branchName: "ai/lin-1",
    state: "Todo",
    labels: [],
    priority: 1,
  };
}

function buildDeps() {
  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    update: vi.fn(),
    updateState: vi.fn(),
  };
  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue(makeIssue()),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
  };
  const githubClient = { getDefaultBranch: vi.fn().mockResolvedValue("main"), getPRDiff: vi.fn() };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(makeRepoEntry()),
    getDefaultRepo: vi.fn().mockReturnValue(makeRepoEntry()),
  };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = { syncState: vi.fn().mockResolvedValue(undefined), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() };
  const gitService = {
    setupRunWorktree: vi.fn().mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/lin-1" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };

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
      executorAgent: { run: vi.fn() },
      reviewerAgent: { run: vi.fn() },
      remediationAgent: { run: vi.fn() },
      logger,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    gitService,
    repoRegistry,
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    logger,
  };
}

describe("OrchestratorService.runPlanning", () => {
  it("rejects when run has no plan to retry from a non-recoverable state", async () => {
    const { deps, runRepo, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Planning });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update
      .mockResolvedValueOnce(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState.mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview, planVersion: 2 }));
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    const result = await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({}),
      "run-1",
      expect.objectContaining({ planVersionOverride: 2 }),
    );
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.PlanReview);
  });

  it("pauses for human clarification when the re-plan still has a blocking open question", async () => {
    const { deps, runRepo, plannerAgent, logger } = buildDeps();
    const run = makeRun({ state: RunState.Planning });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValueOnce(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.HumanClarificationNeeded, planVersion: 2 }));
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.runPlanning("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ blockingCount: 1 }),
      "Re-plan has blocking questions, pausing for human clarification",
    );
  });

  it("includes rejection feedback, prior answers, and prior plan review findings from existing artifacts in the re-plan call", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Planning, planVersion: 2 });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValueOnce(makeRun({ ...run, planVersion: 3 }));
    runRepo.updateState.mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview, planVersion: 3 }));
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "RejectionContext") {
        return Promise.resolve({ payloadJson: { planVersion: 1, feedback: "needs retry", source: "api", mode: "iterate" } });
      }
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan({ planVersion: 2 }) });
      if (type === "HumanAnswers") return Promise.resolve({ payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] } });
      if (type === "ResearchedAnswers") {
        return Promise.resolve({ payloadJson: { summary: "s", completedAt: "now", answers: [{ questionId: "q2", question: "q", answer: "a", confidence: "high" }] } });
      }
      if (type === "PlanReview") return Promise.resolve({ payloadJson: { summary: "review summary", findings: [] } });
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3 }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 3,
        previousPlan: expect.objectContaining({ planVersion: 2 }),
        humanFeedback: { planVersion: 1, feedback: "needs retry" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q2" })],
        planReviewFindings: { summary: "review summary", findings: [] },
      }),
    );
  });
});

describe("OrchestratorService.retryRun", () => {
  it("sets up a fresh worktree when the run has no branch yet, then plans and reviews", async () => {
    const { deps, runRepo, gitService, repoRegistry, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Todo, branchName: null, workingDirectory: "/tmp/repo" });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update
      .mockResolvedValueOnce(makeRun({ ...run, workingDirectory: "/tmp/worktree", branchName: "ai/lin-1" }))
      .mockResolvedValueOnce(
        makeRun({ ...run, state: RunState.Planning, workingDirectory: "/tmp/worktree", branchName: "ai/lin-1", planVersion: 1 }),
      );
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview }));
    repoRegistry.getRepoByName.mockReturnValue(makeRepoEntry());
    plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    const result = await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).toHaveBeenCalledWith("/tmp/worktree", "run-1", "main", "ai/lin-1");
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.PlanReview);
  });

  it("skips worktree setup when the run already has a branch", async () => {
    const { deps, runRepo, gitService, plannerAgent } = buildDeps();
    const run = makeRun({ state: RunState.Todo, branchName: "ai/lin-1" });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning, planVersion: 1 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview, planVersion: 1 }));
    plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.retryRun("run-1");

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runPlanReview", () => {
  it("transitions to AwaitingPlanApproval and posts the plan when the reviewer approves", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const run = makeRun({ state: RunState.PlanReview });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue(makePlanReview({ overallVerdict: "approved" }));
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI plan review: approved"),
    );
  });

  it("throws when there is no Plan artifact for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const run = makeRun({ state: RunState.PlanReview });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("transitions to PlanRevision and delegates to runPlanRevision when the reviewer requests changes", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const run = makeRun({ state: RunState.PlanReview });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    const review = makePlanReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important", type: "gap", title: "Missing step", details: "..." }],
    });
    planReviewerAgent.run.mockResolvedValue(review);
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.PlanRevision }));
    const svc = new OrchestratorService(deps as never);
    const revisedRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const runPlanRevisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(revisedRun);

    const result = await svc.runPlanReview("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Changes Requested"));
    expect(runPlanRevisionSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(revisedRun);
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan, bumps the plan version, transitions to AwaitingPlanApproval, and posts both the plan and the dispositions", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviserAgent } = buildDeps();
    const run = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan() });
      if (type === "PlanReview") return Promise.resolve({ payloadJson: makePlanReview({ overallVerdict: "changes_requested" }) });
      return Promise.resolve(null);
    });
    const revisedPlan = makePlan({ planVersion: 2 });
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", status: "accepted", rationale: "good catch" }] },
      revisedPlan,
    });
    runRepo.update.mockResolvedValue(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.AwaitingPlanApproval, planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanRevision("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Plan Revision Dispositions"),
    );
  });

  it("passes an operator note through to the plan reviser agent when provided", async () => {
    const { deps, runRepo, artifactRepo, planReviserAgent } = buildDeps();
    const run = makeRun({ state: RunState.PlanRevision });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [] },
      revisedPlan: makePlan({ planVersion: 2 }),
    });
    runRepo.update.mockResolvedValue(makeRun({ ...run, planVersion: 2 }));
    runRepo.updateState.mockResolvedValue(makeRun({ ...run, state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision("run-1", { note: "please double-check auth" });

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      undefined,
      expect.anything(),
      "run-1",
      { operatorNote: "please double-check auth" },
    );
  });
});
