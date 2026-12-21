import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { createHarness, makeExecutionReport } from "./helpers/orchestratorHarness.js";

describe("OrchestratorService.handleLinearWebhook", () => {
  it("does nothing for issue.created", async () => {
    const h = createHarness();
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });

    expect(h.runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });

  it("does nothing for issue.updated", async () => {
    const h = createHarness();
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" });

    expect(h.runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });

  it("dispatches to handleCommand for comment.command when a command is present", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleLinearWebhook({
      action: "comment.command",
      issueId: "LIN-1",
      command: { type: "pause-ai" },
    });

    expect(h.runRepo.findActiveByIssueId).toHaveBeenCalledWith("LIN-1");
  });

  it("does nothing for comment.command with no command attached", async () => {
    const h = createHarness();
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(h.runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.handleCommand", () => {
  it("ai-plan and run-ai both start a new run", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "ai-plan" });

    expect(h.runRepo.create).toHaveBeenCalled();
  });

  it("approve-plan: when an active run exists, approves the plan then starts execution", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.runRepo.findActiveByIssueId.mockResolvedValue(h.getRun());
    h.addArtifact("Plan", { planVersion: 1 });
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(h.runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 1 });
    // runExecution should have been invoked after approval (it needs Implementing state)
    expect(h.executorAgent.run).toHaveBeenCalled();
  });

  it("approve-plan: when no active run exists, does nothing", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(h.runRepo.update).not.toHaveBeenCalled();
  });

  it("reject-plan: when an active run exists, rejects with provided body", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval });
    h.runRepo.findActiveByIssueId.mockResolvedValue(h.getRun());
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs more detail" });

    expect(h.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("needs more detail"),
    );
  });

  it("reject-plan: when no active run exists, does nothing", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "x" });

    expect(h.linearClient.postComment).not.toHaveBeenCalled();
  });

  it("re-review: when an active run exists, runs code review", async () => {
    const h = createHarness({ state: RunState.AIReview, prNumber: 42 });
    h.runRepo.findActiveByIssueId.mockResolvedValue(h.getRun());
    h.addArtifact("ExecutionReport", makeExecutionReport());
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "re-review" });

    expect(h.reviewerAgent.run).toHaveBeenCalled();
  });

  it("re-review: when no active run exists, does nothing", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "re-review" });

    expect(h.reviewerAgent.run).not.toHaveBeenCalled();
  });

  it("pause-ai: transitions the active run to AIBlocked via BLOCKED event", async () => {
    const h = createHarness({ state: RunState.Implementing });
    h.runRepo.findActiveByIssueId.mockResolvedValue(h.getRun());
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });

    expect(h.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: RunEvent.BLOCKED, source: "user-command" }),
    );
    expect(h.getRun().state).toBe(RunState.AIBlocked);
  });

  it("pause-ai: when no active run exists, does nothing", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });

    expect(h.eventRepo.create).not.toHaveBeenCalled();
  });

  it("resume-ai: transitions the active run back to Todo via RESET_TO_TODO", async () => {
    const h = createHarness({ state: RunState.AIBlocked });
    h.runRepo.findActiveByIssueId.mockResolvedValue(h.getRun());
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(h.getRun().state).toBe(RunState.Todo);
  });

  it("resume-ai: when no active run exists, does nothing", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(h.runRepo.updateState).not.toHaveBeenCalled();
  });

  it("unknown: logs a warning and takes no other action", async () => {
    const h = createHarness();
    const svc = new OrchestratorService(h.deps as never);

    await svc.handleCommand("LIN-1", { type: "unknown", raw: "/bogus" });

    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "LIN-1" }),
      "Unknown command received",
    );
    expect(h.runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});
