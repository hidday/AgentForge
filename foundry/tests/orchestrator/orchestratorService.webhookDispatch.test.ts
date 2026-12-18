import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run } from "../../src/domain/types.js";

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

function buildDeps() {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn(),
    update: vi.fn(),
  };

  const deps = {
    runRepo,
    artifactRepo: { create: vi.fn(), findByRunId: vi.fn(), findLatestByType: vi.fn() },
    eventRepo: { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) },
    linearClient: { getIssue: vi.fn(), postComment: vi.fn(), getRelatedContext: vi.fn() },
    githubClient: { getPRDiff: vi.fn(), getDefaultBranch: vi.fn() },
    gitService: {
      setupRunWorktree: vi.fn(),
      assertBranch: vi.fn(),
      commitAndPush: vi.fn(),
      removeWorktree: vi.fn(),
      resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
    },
    repoRegistry: {
      resolveForIssue: vi.fn(),
      resolveWorkingDirectory: vi.fn(),
      validateWorkingDirectory: vi.fn(),
      getRepoByName: vi.fn(),
      getDefaultRepo: vi.fn(),
    },
    linearSync: { syncState: vi.fn().mockResolvedValue(undefined) },
    githubSync: {
      syncState: vi.fn().mockResolvedValue(undefined),
      postReviewFindings: vi.fn(),
      postRemediationResolutions: vi.fn(),
      postExecutionReportUpdate: vi.fn(),
    },
    plannerAgent: { run: vi.fn() },
    planReviewerAgent: { run: vi.fn() },
    planReviserAgent: { run: vi.fn() },
    executorAgent: { run: vi.fn() },
    reviewerAgent: { run: vi.fn() },
    remediationAgent: { run: vi.fn() },
    logger,
    dashboardEmitter: {
      emitStateChanged: vi.fn(),
      emitArtifactCreated: vi.fn(),
      emitRunCreated: vi.fn(),
      emitQuestionsAnswered: vi.fn(),
    },
  };

  return { deps, runRepo, logger };
}

describe("OrchestratorService.handleLinearWebhook", () => {
  beforeEach(() => vi.clearAllMocks());

  it("dispatches comment.command with a command payload to handleCommand", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const spy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({
      action: "comment.command",
      issueId: "LIN-1",
      command: { type: "reject-plan", body: "feedback" } as never,
    });

    expect(spy).toHaveBeenCalledWith("LIN-1", { type: "reject-plan", body: "feedback" });
  });

  it("does not call handleCommand for comment.command when no command is present", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(spy).not.toHaveBeenCalled();
  });

  it.each(["issue.created", "issue.updated"] as const)(
    "no-ops for %s action",
    async (action) => {
      const { deps, logger } = buildDeps();
      const svc = new OrchestratorService(deps as never);
      const spy = vi.spyOn(svc, "handleCommand");

      await svc.handleLinearWebhook({ action, issueId: "LIN-1" });

      expect(spy).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalled();
    },
  );
});

describe("OrchestratorService.handleCommand", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["ai-plan", "run-ai"] as const)("'%s' calls startRun with the issue id", async (type) => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type } as never);

    expect(spy).toHaveBeenCalledWith("LIN-1");
  });

  it("'approve-plan' approves and runs execution for the active run", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const run = makeRun();
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const approveSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(run);
    const execSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "approve-plan" } as never);

    expect(approveSpy).toHaveBeenCalledWith(run.id);
    expect(execSpy).toHaveBeenCalledWith(run.id);
  });

  it("'approve-plan' is a no-op when there is no active run for the issue", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const approveSpy = vi.spyOn(svc, "approvePlan");

    await svc.handleCommand("LIN-1", { type: "approve-plan" } as never);

    expect(approveSpy).not.toHaveBeenCalled();
  });

  it("'reject-plan' rejects the active run with the command body and source 'linear'", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const run = makeRun();
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const spy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "nope" } as never);

    expect(spy).toHaveBeenCalledWith(run.id, "nope", "linear");
  });

  it("'reject-plan' is a no-op when there is no active run", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const spy = vi.spyOn(svc, "rejectPlan");

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "nope" } as never);

    expect(spy).not.toHaveBeenCalled();
  });

  it("'re-review' calls runReview for the active run", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const run = makeRun();
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const spy = vi.spyOn(svc, "runReview").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "re-review" } as never);

    expect(spy).toHaveBeenCalledWith(run.id);
  });

  it("'re-review' is a no-op when there is no active run", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const spy = vi.spyOn(svc, "runReview");

    await svc.handleCommand("LIN-1", { type: "re-review" } as never);

    expect(spy).not.toHaveBeenCalled();
  });

  it("'pause-ai' transitions the active run to BLOCKED with source 'user-command'", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const run = makeRun({ state: RunState.Implementing });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIBlocked }));

    await svc.handleCommand("LIN-1", { type: "pause-ai" } as never);

    expect(runRepo.updateState).toHaveBeenCalledWith(run.id, RunState.AIBlocked);
    const eventCall = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(eventCall.eventType).toBe(RunEvent.BLOCKED);
    expect(eventCall.source).toBe("user-command");
  });

  it("'pause-ai' is a no-op when there is no active run", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findActiveByIssueId.mockResolvedValue(null);

    await svc.handleCommand("LIN-1", { type: "pause-ai" } as never);

    expect(runRepo.updateState).not.toHaveBeenCalled();
  });

  it("'resume-ai' transitions the active run via RESET_TO_TODO with source 'user-command'", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const run = makeRun({ state: RunState.AIBlocked });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Todo }));

    await svc.handleCommand("LIN-1", { type: "resume-ai" } as never);

    expect(runRepo.updateState).toHaveBeenCalledWith(run.id, RunState.Todo);
    const eventCall = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(eventCall.eventType).toBe(RunEvent.RESET_TO_TODO);
    expect(eventCall.source).toBe("user-command");
  });

  it("'resume-ai' is a no-op when there is no active run", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    runRepo.findActiveByIssueId.mockResolvedValue(null);

    await svc.handleCommand("LIN-1", { type: "resume-ai" } as never);

    expect(runRepo.updateState).not.toHaveBeenCalled();
  });

  it("'unknown' logs a warning and takes no action", async () => {
    const { deps, runRepo, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "unknown" } as never);

    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "LIN-1" }),
      "Unknown command received",
    );
  });
});

describe("OrchestratorService accessors", () => {
  it("expose the injected repositories and linear client for callers that need direct access", () => {
    const { deps } = buildDeps();
    const agentSkillRepo = { findTopKByRelevance: vi.fn(), incrementSuccess: vi.fn(), incrementFailure: vi.fn(), archiveIfLowUtility: vi.fn() };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    expect(svc.getRunRepo()).toBe(deps.runRepo);
    expect(svc.getArtifactRepo()).toBe(deps.artifactRepo);
    expect(svc.getEventRepo()).toBe(deps.eventRepo);
    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
    expect(svc.getLinearClient()).toBe(deps.linearClient);
  });

  it("getAgentSkillRepo returns undefined when none was injected", () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });
});
