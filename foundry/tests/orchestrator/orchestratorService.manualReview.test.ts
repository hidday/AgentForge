import { describe, it, expect } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { createHarness, makePlan, makePlanReview } from "./helpers/orchestratorHarness.js";

describe("OrchestratorService.runManualReReview", () => {
  it("throws when there is no Plan artifact", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
  });

  it("returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan());
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(h.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: RunEvent.RE_REVIEW_REQUESTED }),
    );
  });

  it("still returns to AwaitingPlanApproval (not PlanRevision) when the reviewer requests changes", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan());
    h.planReviewerAgent.run.mockImplementation(async () => {
      const review = makePlanReview({ overallVerdict: "changes_requested" });
      h.addArtifact("PlanReview", review);
      return review;
    });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("forwards an operator note to the plan reviewer agent", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan());
    const svc = new OrchestratorService(h.deps as never);

    await svc.runManualReReview("run-1", { note: "double-check auth" });

    expect(h.planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "double-check auth" },
    );
    expect(h.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: RunEvent.RE_REVIEW_REQUESTED,
        payloadJson: expect.objectContaining({ trigger: "re-review", note: "double-check auth" }),
      }),
    );
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("throws when there is no Plan artifact", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    const svc = new OrchestratorService(h.deps as never);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(
      "No plan artifact found for run run-1",
    );
  });

  it("stays at AwaitingPlanApproval without revising when the reviewer approves", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan());
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runManualPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(h.planReviserAgent.run).not.toHaveBeenCalled();
  });

  it("revises the plan when the reviewer requests changes", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan());
    h.planReviewerAgent.run.mockImplementation(async () => {
      const review = makePlanReview({ overallVerdict: "changes_requested" });
      h.addArtifact("PlanReview", review);
      return review;
    });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.runManualPlanRevision("run-1");

    expect(h.planReviserAgent.run).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("forwards an operator note through to the plan revision step", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.addArtifact("Plan", makePlan());
    h.planReviewerAgent.run.mockImplementation(async () => {
      const review = makePlanReview({ overallVerdict: "changes_requested" });
      h.addArtifact("PlanReview", review);
      return review;
    });
    const svc = new OrchestratorService(h.deps as never);

    await svc.runManualPlanRevision("run-1", { note: "simplify step 2" });

    expect(h.planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "simplify step 2" },
    );
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("runs distillation, transitions to Done, and posts the completion comment", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(h.distillationAgent.run).toHaveBeenCalledWith("run-1", expect.anything());
    expect(result.state).toBe(RunState.Done);
    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "Human review approved. Run is **Done**.",
    );
  });

  it("continues to completion even when distillation fails (best-effort)", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview });
    h.distillationAgent.run.mockRejectedValue(new Error("distillation boom"));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distillation boom" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });

  it("cleans up the worktree when the run reaches Done and the worktree differs from the main repo path", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/run-1/worktree" });
    h.gitService.resolveMainRepoPath.mockReturnValue("/tmp/run-1/main");
    const svc = new OrchestratorService(h.deps as never);

    await svc.approveHumanReview("run-1");

    expect(h.gitService.removeWorktree).toHaveBeenCalledWith(
      "/tmp/run-1/main",
      "/tmp/run-1/worktree",
    );
  });

  it("does not clean up when the resolved main repo path matches the run's own working directory", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/run-1" });
    h.gitService.resolveMainRepoPath.mockReturnValue("/tmp/run-1");
    const svc = new OrchestratorService(h.deps as never);

    await svc.approveHumanReview("run-1");

    expect(h.gitService.removeWorktree).not.toHaveBeenCalled();
  });
});
