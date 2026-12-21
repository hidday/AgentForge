import { describe, it, expect } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { createHarness, makePlan } from "./helpers/orchestratorHarness.js";

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without creating a new one", async () => {
    const h = createHarness({ state: RunState.Planning });
    h.runRepo.findActiveByIssueId.mockResolvedValue(h.getRun());
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result).toEqual(h.getRun());
    expect(h.runRepo.create).not.toHaveBeenCalled();
  });

  it("creates a run, sets up the worktree, plans, and proceeds through plan review when there are no blockers", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.startRun("LIN-1");

    expect(h.runRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ linearIssueId: "LIN-1", repo: "acme/widget" }),
    );
    expect(h.gitService.setupRunWorktree).toHaveBeenCalled();
    expect(h.plannerAgent.run).toHaveBeenCalled();
    expect(h.dashboardEmitter.emitRunCreated).toHaveBeenCalled();
    expect(h.planReviewerAgent.run).toHaveBeenCalled();
    // Default plan review verdict is "approved" -> AwaitingPlanApproval
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("pauses for human clarification when the plan has blocking open questions", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    h.plannerAgent.run.mockImplementation(async () => {
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      });
      h.addArtifact("Plan", plan, plan.planVersion);
      return plan;
    });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(h.planReviewerAgent.run).not.toHaveBeenCalled();
    // TaskBundle artifact persisted up-front regardless of the blocking branch
    expect(h.getArtifacts("TaskBundle")).toHaveLength(1);
  });

  it("persists the TaskBundle artifact exactly once even when a research re-plan runs", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.startRun("LIN-1");

    expect(h.getArtifacts("TaskBundle")).toHaveLength(1);
  });

  it("falls back to the config default branch when GitHub lookup of the default branch fails", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    h.githubClient.getDefaultBranch.mockRejectedValue(new Error("rate limited"));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.startRun("LIN-1");

    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "rate limited" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("uses the GitHub remote default branch when it differs from the configured one", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    h.githubClient.getDefaultBranch.mockResolvedValue("trunk");
    const svc = new OrchestratorService(h.deps as never);

    await svc.startRun("LIN-1");

    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ config: "main", remote: "trunk" }),
      "Config defaultBranch differs from GitHub, using remote value",
    );
  });

  it("includes relatedContext on the bundle when the Linear parent/blockers are present", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    h.linearClient.getRelatedContext.mockResolvedValue({
      parent: {
        id: "p1",
        title: "Parent",
        description: "d",
        state: "Todo",
        labels: [],
        priority: 1,
      },
      blockers: [],
    });
    const svc = new OrchestratorService(h.deps as never);

    await svc.startRun("LIN-1");

    const taskBundleArtifact = h.getArtifacts("TaskBundle")[0];
    expect((taskBundleArtifact.payloadJson as { relatedContext?: unknown }).relatedContext).toBeDefined();
  });
});
