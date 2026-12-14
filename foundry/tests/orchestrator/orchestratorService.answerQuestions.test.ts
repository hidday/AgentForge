import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyError, ValidationError } from "../../src/utils/errors.js";
import type { Run, HumanAnswer } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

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
    state: RunState.HumanClarificationNeeded,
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
    openQuestions: [{ id: "q1", question: "Which auth provider?", requiredForExecution: true }],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
    testPlan: "Run tests",
    confidence: 0.8,
    ...overrides,
  };
}

function buildDeps() {
  const runRepo = { findActiveByIssueId: vi.fn(), findById: vi.fn(), findAll: vi.fn(), create: vi.fn(), findByIssueId: vi.fn(), update: vi.fn(), updateState: vi.fn() };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }), findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = { getIssue: vi.fn(), postComment: vi.fn().mockResolvedValue(undefined), getRelatedContext: vi.fn() };
  const dashboardEmitter = { emitRunCreated: vi.fn(), emitStateChanged: vi.fn(), emitQuestionsAnswered: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const plannerAgent = { run: vi.fn() };

  return {
    deps: {
      runRepo,
      artifactRepo,
      eventRepo,
      linearClient,
      githubClient: { getDefaultBranch: vi.fn(), getPRDiff: vi.fn() },
      gitService: { setupRunWorktree: vi.fn(), assertBranch: vi.fn(), commitAndPush: vi.fn(), removeWorktree: vi.fn().mockResolvedValue(undefined), resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree") },
      repoRegistry: { resolveForIssue: vi.fn(), resolveWorkingDirectory: vi.fn(), validateWorkingDirectory: vi.fn(), getRepoByName: vi.fn(), getDefaultRepo: vi.fn() },
      linearSync: { syncState: vi.fn().mockResolvedValue(undefined) },
      githubSync: { syncState: vi.fn().mockResolvedValue(undefined), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() },
      plannerAgent,
      planReviewerAgent: { run: vi.fn() },
      planReviserAgent: { run: vi.fn() },
      executorAgent: { run: vi.fn() },
      reviewerAgent: { run: vi.fn() },
      remediationAgent: { run: vi.fn() },
      dashboardEmitter,
      logger,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    dashboardEmitter,
    plannerAgent,
    logger,
  };
}

const ANSWER: HumanAnswer = { questionId: "q1", answer: "Auth0" };

describe("OrchestratorService.answerQuestions", () => {
  it("rejects when the run is in a state that cannot accept answers", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", [ANSWER])).rejects.toThrow(PolicyError);
  });

  it("throws when there is no plan artifact to validate the answers against", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", [ANSWER])).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("rejects an answer whose questionId does not belong to the latest plan", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "bogus", answer: "x" }]),
    ).rejects.toThrow(ValidationError);
  });

  it("in AwaitingPlanApproval: records the answers and emits the event, but does not re-plan", async () => {
    const { deps, runRepo, artifactRepo, dashboardEmitter, plannerAgent, logger } = buildDeps();
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", [ANSWER]);

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", type: "HumanAnswers" }),
    );
    expect(dashboardEmitter.emitQuestionsAnswered).toHaveBeenCalledWith("run-1", 1);
    expect(plannerAgent.run).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", answerCount: 1 }),
      "Answers recorded for AwaitingPlanApproval run (no re-planning)",
    );
    expect(result).toBe(run);
  });

  it("in HumanClarificationNeeded: rejects when a required question is left unanswered", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan"
        ? Promise.resolve({
            payloadJson: makePlan({
              openQuestions: [
                { id: "q1", question: "Auth?", requiredForExecution: true },
                { id: "q2", question: "DB?", requiredForExecution: true },
              ],
            }),
          })
        : Promise.resolve(null),
    );
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", [ANSWER])).rejects.toThrow(/Missing answers for required questions: q2/);
  });

  it("re-plans and proceeds straight to plan review when no blocking questions remain", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan() });
      if (type === "TaskBundle") return Promise.resolve({ payloadJson: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] } });
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);
    const reviewedRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(reviewedRun);

    const result = await svc.answerQuestions("run-1", [ANSWER]);

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ humanAnswers: [ANSWER], planVersionOverride: 2 }),
    );
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(result).toBe(reviewedRun);
  });

  it("throws when the original TaskBundle artifact is missing before re-planning", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan() });
      return Promise.resolve(null);
    });
    runRepo.updateState.mockResolvedValueOnce(makeRun({ state: RunState.Planning }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.answerQuestions("run-1", [ANSWER])).rejects.toThrow(
      "No TaskBundle artifact found for run run-1",
    );
    expect(plannerAgent.run).not.toHaveBeenCalled();
  });

  it("loops back to HumanClarificationNeeded with an incremented iteration count when blockers remain and the max hasn't been reached", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, eventRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan() });
      if (type === "TaskBundle") return Promise.resolve({ payloadJson: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] } });
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([{ eventType: "NEEDS_HUMAN_CLARIFICATION" }]);
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q2", question: "Still unclear", requiredForExecution: true }] }),
    );
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", [ANSWER]);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });

  it("fails the run with CLARIFICATION_EXHAUSTED once the max clarification iterations is reached", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, eventRepo, logger } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan() });
      if (type === "TaskBundle") return Promise.resolve({ payloadJson: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] } });
      return Promise.resolve(null);
    });
    eventRepo.findByRunId.mockResolvedValue([
      { eventType: "NEEDS_HUMAN_CLARIFICATION" },
      { eventType: "NEEDS_HUMAN_CLARIFICATION" },
      { eventType: "NEEDS_HUMAN_CLARIFICATION" },
    ]);
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q2", question: "Still unclear", requiredForExecution: true }] }),
    );
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.Failed, planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", [ANSWER]);

    expect(result.state).toBe(RunState.Failed);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", clarificationCount: 3, maxIterations: 3 }),
      "Clarification exhausted — run failed",
    );
  });
});
