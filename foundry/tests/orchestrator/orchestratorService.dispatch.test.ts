import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { LinearCommand } from "../../src/linear/linearCommandParser.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: 5,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function buildDeps(overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn(),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateState: vi.fn(),
    findByIssueId: vi.fn(),
  };
  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = {
    getIssue: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
  };
  const githubClient = { getPRDiff: vi.fn() };
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/main-repo"),
  };
  const repoRegistry = { resolveForIssue: vi.fn(), resolveWorkingDirectory: vi.fn(), validateWorkingDirectory: vi.fn(), getRepoByName: vi.fn(), getDefaultRepo: vi.fn() };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = { syncState: vi.fn().mockResolvedValue(undefined), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() };
  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const logger = makeLogger();
  const dashboardEmitter = { emitStateChanged: vi.fn(), emitArtifactCreated: vi.fn(), emitRunCreated: vi.fn(), emitQuestionsAnswered: vi.fn() };

  return {
    deps: {
      runRepo, artifactRepo, eventRepo, linearClient, githubClient, gitService, repoRegistry,
      linearSync, githubSync, plannerAgent, planReviewerAgent, planReviserAgent, executorAgent,
      reviewerAgent, remediationAgent, logger, dashboardEmitter,
      ...overrides,
    },
    runRepo, artifactRepo, eventRepo, linearClient, gitService, linearSync, githubSync,
    dashboardEmitter, logger,
  };
}

describe("OrchestratorService.handleLinearWebhook", () => {
  it("dispatches a comment.command action to handleCommand when a command is present", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1", command: { type: "approve-plan" } });

    expect(handleCommandSpy).toHaveBeenCalledWith("LIN-1", { type: "approve-plan" });
  });

  it("does not dispatch comment.command when no command is attached", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it.each(["issue.created", "issue.updated", "some.other.action"])(
    "does nothing but log for action %s",
    async (action) => {
      const { deps, logger } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

      await svc.handleLinearWebhook({ action, issueId: "LIN-1" });

      expect(handleCommandSpy).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        { action, issueId: "LIN-1" },
        "Handling Linear webhook",
      );
    },
  );
});

describe("OrchestratorService.handleCommand", () => {
  function command(type: LinearCommand["type"], extra: Partial<LinearCommand> = {}): LinearCommand {
    return { type, ...extra } as LinearCommand;
  }

  it("ai-plan and run-ai both start a new run", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", command("ai-plan"));
    await svc.handleCommand("LIN-1", command("run-ai"));

    expect(startRunSpy).toHaveBeenCalledTimes(2);
    expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
  });

  it("approve-plan approves and then executes the active run for the issue", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findActiveByIssueId.mockResolvedValue(makeRun({ id: "run-5" }));
    const svc = new OrchestratorService(deps as never);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(makeRun());
    const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", command("approve-plan"));

    expect(approvePlanSpy).toHaveBeenCalledWith("run-5");
    expect(runExecutionSpy).toHaveBeenCalledWith("run-5");
  });

  it("approve-plan does nothing when there is no active run for the issue", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", command("approve-plan"));

    expect(approvePlanSpy).not.toHaveBeenCalled();
  });

  it("reject-plan rejects the active run with the command body", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findActiveByIssueId.mockResolvedValue(makeRun({ id: "run-5" }));
    const svc = new OrchestratorService(deps as never);
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", command("reject-plan", { body: "needs OAuth2" }));

    expect(rejectPlanSpy).toHaveBeenCalledWith("run-5", "needs OAuth2", "linear");
  });

  it("re-review triggers runReview on the active run", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findActiveByIssueId.mockResolvedValue(makeRun({ id: "run-5" }));
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", command("re-review"));

    expect(runReviewSpy).toHaveBeenCalledWith("run-5");
  });

  it("pause-ai transitions the active run with BLOCKED", async () => {
    const { deps, runRepo, eventRepo } = buildDeps();
    const run = makeRun({ id: "run-5", state: RunState.Implementing });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue({ ...run, state: RunState.AIBlocked });
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", command("pause-ai"));

    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-5", eventType: "BLOCKED", source: "user-command" }),
    );
    expect(runRepo.updateState).toHaveBeenCalledWith("run-5", RunState.AIBlocked);
  });

  it("resume-ai transitions a blocked run back to Todo", async () => {
    const { deps, runRepo, eventRepo } = buildDeps();
    const run = makeRun({ id: "run-5", state: RunState.AIBlocked });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue({ ...run, state: RunState.Todo });
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", command("resume-ai"));

    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-5", eventType: "RESET_TO_TODO", source: "user-command" }),
    );
    expect(runRepo.updateState).toHaveBeenCalledWith("run-5", RunState.Todo);
  });

  it("logs a warning for an unknown command and takes no action", async () => {
    const { deps, logger, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", command("unknown"));

    expect(logger.warn).toHaveBeenCalledWith(
      { issueId: "LIN-1", command: command("unknown") },
      "Unknown command received",
    );
    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.markReady", () => {
  it("throws when the run does not exist", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("missing")).rejects.toThrow("Run not found: missing");
  });

  it("throws a policy violation when checks have not passed", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const run = makeRun({ prNumber: 5 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: { overallVerdict: "approved", findings: [] } });
      if (type === "ExecutionReport") {
        return Promise.resolve({
          payloadJson: {
            checks: {
              lint: { status: "fail" },
              typecheck: { status: "pass" },
              tests: { status: "pass" },
            },
          },
        });
      }
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady(run.id)).rejects.toThrow(/failing checks/);
  });

  it("posts a completion comment and returns the run when policy checks pass", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const run = makeRun({ prNumber: 5, linearIssueId: "LIN-9" });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: { overallVerdict: "approved", findings: [] } });
      if (type === "ExecutionReport") {
        return Promise.resolve({
          payloadJson: {
            checks: {
              lint: { status: "pass" },
              typecheck: { status: "pass" },
              tests: { status: "pass" },
            },
          },
        });
      }
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.markReady(run.id);

    expect(result).toBe(run);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-9",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("transitions ReadyForHumanReview -> Done, cleans up the worktree, and posts a comment", async () => {
    const { deps, runRepo, linearClient, gitService, eventRepo, linearSync, githubSync } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview, linearIssueId: "LIN-9", workingDirectory: "/tmp/worktree" });
    runRepo.findById.mockResolvedValue(run);
    const doneRun = { ...run, state: RunState.Done };
    runRepo.updateState.mockResolvedValue(doneRun);
    gitService.resolveMainRepoPath.mockReturnValue("/tmp/main-repo");
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview(run.id);

    expect(result.state).toBe(RunState.Done);
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: run.id, eventType: "HUMAN_APPROVED" }),
    );
    expect(linearSync.syncState).toHaveBeenCalledWith(doneRun);
    expect(githubSync.syncState).toHaveBeenCalledWith(doneRun);
    expect(gitService.removeWorktree).toHaveBeenCalledWith("/tmp/main-repo", "/tmp/worktree");
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-9", "Human review approved. Run is **Done**.");
  });

  it("does not remove the worktree when the working directory IS the main repo path", async () => {
    const { deps, runRepo, gitService } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/repo/main" });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue({ ...run, state: RunState.Done });
    gitService.resolveMainRepoPath.mockReturnValue("/repo/main");
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview(run.id);

    expect(gitService.removeWorktree).not.toHaveBeenCalled();
  });

  it("runs the distillation agent best-effort and ignores its failure", async () => {
    const { deps, runRepo, logger } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue({ ...run, state: RunState.Done });
    const distillationAgent = { run: vi.fn().mockRejectedValue(new Error("distill failed")) };
    const svc = new OrchestratorService({ ...deps, distillationAgent } as never);

    await expect(svc.approveHumanReview(run.id)).resolves.toBeDefined();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: run.id, error: "distill failed" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });

  it("invokes the distillation agent when configured and it succeeds", async () => {
    const { deps, runRepo } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue({ ...run, state: RunState.Done });
    const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
    const svc = new OrchestratorService({ ...deps, distillationAgent } as never);

    await svc.approveHumanReview(run.id);

    expect(distillationAgent.run).toHaveBeenCalledWith(run.id, run);
  });
});
