import { describe, it, expect } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { createHarness, makePlan, makePlanReview } from "./helpers/orchestratorHarness.js";

describe("OrchestratorService.runPlanning", () => {
  it("re-plans using prior rejection/human-answer/research context and proceeds to plan review", async () => {
    const h = createHarness({ state: RunState.Planning, planVersion: 1 });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.addArtifact("RejectionContext", {
      planVersion: 1,
      feedback: "please add tests",
      source: "api",
      mode: "iterate",
    });
    h.addArtifact("HumanAnswers", { answers: [{ questionId: "q1", answer: "yes" }] });
    h.addArtifact("PlanReview", makePlanReview({ overallVerdict: "changes_requested" }));

    const svc = new OrchestratorService(h.deps as never);
    const result = await svc.runPlanning("run-1");

    expect(h.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 2,
        humanFeedback: { planVersion: 1, feedback: "please add tests" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
      }),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("pauses for clarification when the re-plan still has blocking questions", async () => {
    const h = createHarness({ state: RunState.Planning, planVersion: 1 });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.plannerAgent.run.mockImplementation(async () => {
      const plan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which region?", requiredForExecution: true }],
      });
      h.addArtifact("Plan", plan, plan.planVersion);
      return plan;
    });

    const svc = new OrchestratorService(h.deps as never);
    const result = await svc.runPlanning("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(h.planReviewerAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.retryRun", () => {
  it("re-establishes the worktree when the run has no branch yet", async () => {
    const h = createHarness({ state: RunState.Todo, branchName: null });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.retryRun("run-1");

    expect(h.gitService.setupRunWorktree).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("skips worktree setup when the run already has a branch", async () => {
    const h = createHarness({ state: RunState.Todo, branchName: "ai/run-1" });
    const svc = new OrchestratorService(h.deps as never);

    await svc.retryRun("run-1");

    expect(h.gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("falls back to the registry's default repo when the run's own repo is unregistered", async () => {
    const h = createHarness({ state: RunState.Todo, branchName: null });
    h.repoRegistry.getRepoByName.mockReturnValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.retryRun("run-1");

    expect(h.repoRegistry.getDefaultRepo).toHaveBeenCalled();
    expect(h.gitService.setupRunWorktree).toHaveBeenCalled();
  });

  it("pauses for clarification when the re-plan has blocking questions", async () => {
    const h = createHarness({ state: RunState.Todo, branchName: "ai/run-1" });
    h.plannerAgent.run.mockImplementation(async () => {
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Which?", requiredForExecution: true }],
      });
      h.addArtifact("Plan", plan, plan.planVersion);
      return plan;
    });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.retryRun("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.runPlanReview", () => {
  it("throws when there is no Plan artifact", async () => {
    const h = createHarness({ state: RunState.PlanReview });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runPlanReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("transitions to AwaitingPlanApproval and posts a comment when the review is approved", async () => {
    const h = createHarness({ state: RunState.PlanReview });
    h.addArtifact("Plan", makePlan());
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runPlanReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("approved"),
    );
  });

  it("requests a plan revision when the review requests changes", async () => {
    const h = createHarness({ state: RunState.PlanReview });
    h.addArtifact("Plan", makePlan());
    h.planReviewerAgent.run.mockImplementation(async () => {
      const review = makePlanReview({ overallVerdict: "changes_requested" });
      h.addArtifact("PlanReview", review);
      return review;
    });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runPlanReview("run-1");

    expect(h.planReviserAgent.run).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("revises the plan, records the new version, and posts the revision comment", async () => {
    const h = createHarness({ state: RunState.PlanRevision, planVersion: 1 });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.addArtifact("PlanReview", makePlanReview({ overallVerdict: "changes_requested" }));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(h.runRepo.update).toHaveBeenCalledWith("run-1", { planVersion: 2 });
    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Plan Revision Dispositions"),
    );
  });

  it("forwards an operator note to the plan reviser agent", async () => {
    const h = createHarness({ state: RunState.PlanRevision, planVersion: 1 });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.addArtifact("PlanReview", makePlanReview({ overallVerdict: "changes_requested" }));
    const svc = new OrchestratorService(h.deps as never);

    await svc.runPlanRevision("run-1", { note: "focus on perf" });

    expect(h.planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "focus on perf" },
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("throws when there is no Plan artifact", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("records approvedPlanVersion, transitions to Implementing, and posts a plain comment", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan({ planVersion: 3 }));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.approvePlan("run-1");

    expect(h.runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 3 });
    expect(result.state).toBe(RunState.Implementing);
    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringMatching(/^Plan v3 approved\. Starting implementation\.\.\.$/),
    );
  });

  it("includes the operator note in the approval comment when provided", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan({ planVersion: 3 }));
    const svc = new OrchestratorService(h.deps as never);

    await svc.approvePlan("run-1", { note: "ship it fast" });

    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("ship it fast"),
    );
  });
});
