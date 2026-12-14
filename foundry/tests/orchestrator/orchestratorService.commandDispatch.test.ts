import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { LinearCommand } from "../../src/linear/linearCommandParser.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function buildService() {
  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    update: vi.fn(),
    updateState: vi.fn(),
  };
  const artifactRepo = { create: vi.fn(), findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const eventRepo = { create: vi.fn(), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = { getIssue: vi.fn(), postComment: vi.fn(), getRelatedContext: vi.fn() };
  const githubClient = { getDefaultBranch: vi.fn(), getPRDiff: vi.fn() };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn(),
    getDefaultRepo: vi.fn(),
  };
  const linearSync = { syncState: vi.fn() };
  const githubSync = { syncState: vi.fn(), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() };
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn(),
    resolveMainRepoPath: vi.fn(),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const svc = new OrchestratorService({
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    gitService,
    repoRegistry,
    linearSync,
    githubSync,
    plannerAgent: { run: vi.fn() },
    planReviewerAgent: { run: vi.fn() },
    planReviserAgent: { run: vi.fn() },
    executorAgent: { run: vi.fn() },
    reviewerAgent: { run: vi.fn() },
    remediationAgent: { run: vi.fn() },
    logger,
  } as never);

  return { svc, runRepo, logger };
}

describe("OrchestratorService.handleLinearWebhook", () => {
  it("delegates to handleCommand for 'comment.command' actions that carry a command", async () => {
    const { svc } = buildService();
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);
    const command: LinearCommand = { type: "ai-plan" };

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1", command });

    expect(handleCommandSpy).toHaveBeenCalledWith("LIN-1", command);
  });

  it("does not call handleCommand for 'comment.command' when no command is attached", async () => {
    const { svc } = buildService();
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it.each(["issue.created", "issue.updated", "some.other.action"])(
    "is a no-op for action %s",
    async (action) => {
      const { svc } = buildService();
      const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

      await expect(
        svc.handleLinearWebhook({ action, issueId: "LIN-1" }),
      ).resolves.toBeUndefined();
      expect(handleCommandSpy).not.toHaveBeenCalled();
    },
  );
});

describe("OrchestratorService.handleCommand", () => {
  let fixture: ReturnType<typeof buildService>;

  beforeEach(() => {
    fixture = buildService();
  });

  it("starts a new run for 'ai-plan' and 'run-ai'", async () => {
    const { svc } = fixture;
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "ai-plan" });
    await svc.handleCommand("LIN-1", { type: "run-ai" });

    expect(startRunSpy).toHaveBeenCalledTimes(2);
    expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
  });

  it("approves the plan and kicks off execution for 'approve-plan' when an active run exists", async () => {
    const { svc, runRepo } = fixture;
    const run = makeRun({ id: "run-active" });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(run);
    const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(approvePlanSpy).toHaveBeenCalledWith("run-active");
    expect(runExecutionSpy).toHaveBeenCalledWith("run-active");
  });

  it("does nothing for 'approve-plan' when there is no active run for the issue", async () => {
    const { svc, runRepo } = fixture;
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(approvePlanSpy).not.toHaveBeenCalled();
  });

  it("rejects the plan with the comment body for 'reject-plan'", async () => {
    const { svc, runRepo } = fixture;
    const run = makeRun({ id: "run-active" });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs OAuth2" });

    expect(rejectPlanSpy).toHaveBeenCalledWith("run-active", "needs OAuth2", "linear");
  });

  it("does nothing for 'reject-plan' when there is no active run", async () => {
    const { svc, runRepo } = fixture;
    runRepo.findActiveByIssueId.mockResolvedValue(null);
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "x" });

    expect(rejectPlanSpy).not.toHaveBeenCalled();
  });

  it("triggers a re-review for 're-review' when an active run exists", async () => {
    const { svc, runRepo } = fixture;
    const run = makeRun({ id: "run-active" });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "re-review" });

    expect(runReviewSpy).toHaveBeenCalledWith("run-active");
  });

  it("transitions the run with BLOCKED for 'pause-ai' when an active run exists", async () => {
    const { svc, runRepo } = fixture;
    const run = makeRun({ id: "run-active" });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...a: unknown[]) => Promise<Run> }, "transitionAndRecord")
      .mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });

    expect(transitionSpy).toHaveBeenCalledWith(run, RunEvent.BLOCKED, "user-command");
  });

  it("transitions the run with RESET_TO_TODO for 'resume-ai' when an active run exists", async () => {
    const { svc, runRepo } = fixture;
    const run = makeRun({ id: "run-active" });
    runRepo.findActiveByIssueId.mockResolvedValue(run);
    const transitionSpy = vi
      .spyOn(svc as unknown as { transitionAndRecord: (...a: unknown[]) => Promise<Run> }, "transitionAndRecord")
      .mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(transitionSpy).toHaveBeenCalledWith(run, RunEvent.RESET_TO_TODO, "user-command");
  });

  it("logs a warning and takes no action for an 'unknown' command", async () => {
    const { svc, logger, runRepo } = fixture;

    await svc.handleCommand("LIN-1", { type: "unknown", raw: "/bogus" });

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "LIN-1" }),
      "Unknown command received",
    );
    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});
