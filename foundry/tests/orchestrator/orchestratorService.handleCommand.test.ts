import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { LinearCommand } from "../../src/linear/linearCommandParser.js";

/**
 * These tests exercise the dispatch logic of handleLinearWebhook() and
 * handleCommand() -- which run/state-mutating method each inbound webhook
 * action and slash command routes to -- by spying on the service's own
 * public methods rather than re-building the full agent/repo dependency
 * graph (already covered in depth by the rejectPlan/clarification/etc.
 * suites). Only the minimal deps handleCommand touches directly
 * (runRepo.findActiveByIssueId) are real mocks.
 */
function buildService() {
  const runRepo = { findActiveByIssueId: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const deps = {
    runRepo,
    artifactRepo: {},
    eventRepo: {},
    linearClient: {},
    githubClient: {},
    gitService: {},
    repoRegistry: {},
    linearSync: {},
    githubSync: {},
    plannerAgent: {},
    planReviewerAgent: {},
    planReviserAgent: {},
    executorAgent: {},
    reviewerAgent: {},
    remediationAgent: {},
    logger,
  };

  const svc = new OrchestratorService(deps as never);
  return { svc, runRepo, logger };
}

describe("OrchestratorService.handleLinearWebhook", () => {
  it("dispatches to handleCommand for a comment.command action with a command payload", async () => {
    const { svc } = buildService();
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);
    const command: LinearCommand = { type: "approve-plan" };

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1", command });

    expect(handleCommandSpy).toHaveBeenCalledWith("LIN-1", command);
  });

  it("does not dispatch for a comment.command action with no command payload", async () => {
    const { svc } = buildService();
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it("is a no-op for issue.created and issue.updated actions", async () => {
    const { svc } = buildService();
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });
    await svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it("is a no-op for an unrecognized action", async () => {
    const { svc, logger } = buildService();

    await svc.handleLinearWebhook({ action: "something.else", issueId: "LIN-1" });

    expect(logger.info).toHaveBeenCalledWith(
      { action: "something.else", issueId: "LIN-1" },
      "Handling Linear webhook",
    );
  });
});

describe("OrchestratorService.handleCommand", () => {
  let svc: OrchestratorService;
  let runRepo: { findActiveByIssueId: ReturnType<typeof vi.fn> };
  let logger: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    ({ svc, runRepo, logger } = buildService());
  });

  it.each([["ai-plan"], ["run-ai"]] as const)("'%s' starts a new run for the issue", async (type) => {
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue({} as never);

    await svc.handleCommand("LIN-1", { type });

    expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
  });

  it("'approve-plan' approves and then immediately executes the active run", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue({} as never);
    const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue({} as never);

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(approvePlanSpy).toHaveBeenCalledWith("run-1");
    expect(runExecutionSpy).toHaveBeenCalledWith("run-1");
  });

  it("'approve-plan' does nothing when there is no active run for the issue", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue({} as never);

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(approvePlanSpy).not.toHaveBeenCalled();
  });

  it("'reject-plan' rejects the active run's plan with the command body and 'linear' source", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue({} as never);

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs more detail" });

    expect(rejectPlanSpy).toHaveBeenCalledWith("run-1", "needs more detail", "linear");
  });

  it("'reject-plan' does nothing when there is no active run", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue({} as never);

    await svc.handleCommand("LIN-1", { type: "reject-plan" });

    expect(rejectPlanSpy).not.toHaveBeenCalled();
  });

  it("'re-review' re-runs the review stage for the active run", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue({ id: "run-1" });
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue({} as never);

    await svc.handleCommand("LIN-1", { type: "re-review" });

    expect(runReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("'pause-ai' transitions the active run with a BLOCKED event from a user-command source", async () => {
    const run = { id: "run-1" };
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...args: unknown[]) => Promise<unknown> }, "transitionAndRecord")
      .mockResolvedValue(undefined);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });

    expect(transitionSpy).toHaveBeenCalledWith(run, RunEvent.BLOCKED, "user-command");
  });

  it("'resume-ai' transitions the active run with a RESET_TO_TODO event", async () => {
    const run = { id: "run-1" };
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...args: unknown[]) => Promise<unknown> }, "transitionAndRecord")
      .mockResolvedValue(undefined);

    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(transitionSpy).toHaveBeenCalledWith(run, RunEvent.RESET_TO_TODO, "user-command");
  });

  it("'pause-ai'/'resume-ai' do nothing when there is no active run", async () => {
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...args: unknown[]) => Promise<unknown> }, "transitionAndRecord")
      .mockResolvedValue(undefined);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });
    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(transitionSpy).not.toHaveBeenCalled();
  });

  it("'unknown' logs a warning and dispatches nothing else", async () => {
    const command = { type: "unknown", raw: "/not-a-command" } as const;

    await svc.handleCommand("LIN-1", command);

    expect(logger.warn).toHaveBeenCalledWith({ issueId: "LIN-1", command }, "Unknown command received");
  });
});
