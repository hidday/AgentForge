import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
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
    prNumber: null,
    state: RunState.Todo,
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

function buildDeps(overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn(),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn(),
    update: vi.fn(),
  };

  const artifactRepo = {
    create: vi.fn(),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn() };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn(),
    getDefaultRepo: vi.fn(),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const dashboardEmitter = {
    emitStateChanged: vi.fn(),
    emitArtifactCreated: vi.fn(),
    emitRunCreated: vi.fn(),
    emitQuestionsAnswered: vi.fn(),
  };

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
      executorAgent,
      reviewerAgent,
      remediationAgent,
      logger,
      dashboardEmitter,
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    logger,
  };
}

describe("OrchestratorService.handleLinearWebhook", () => {
  it("does nothing for 'issue.created' action", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });

    expect(startRunSpy).not.toHaveBeenCalled();
  });

  it("does nothing for 'issue.updated' action", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it("does nothing for an unrecognized action", async () => {
    const { deps, logger } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.handleLinearWebhook({ action: "something.else", issueId: "LIN-1" }),
    ).resolves.toBeUndefined();
    expect(logger.info).toHaveBeenCalled();
  });

  it("calls handleCommand when action is 'comment.command' and a command is present", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    const command: LinearCommand = { type: "ai-plan" };
    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1", command });

    expect(handleCommandSpy).toHaveBeenCalledWith("LIN-1", command);
  });

  it("does NOT call handleCommand when action is 'comment.command' but command is absent", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.handleCommand", () => {
  it("routes 'ai-plan' to startRun", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "ai-plan" });

    expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
  });

  it("routes 'run-ai' to startRun", async () => {
    const { deps } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "run-ai" });

    expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
  });

  describe("approve-plan", () => {
    it("calls approvePlan then runExecution when an active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      const run = makeRun({ id: "run-7" });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      const svc = new OrchestratorService(deps as never);
      const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(run);
      const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(run);

      await svc.handleCommand("LIN-1", { type: "approve-plan" });

      expect(approvePlanSpy).toHaveBeenCalledWith("run-7");
      expect(runExecutionSpy).toHaveBeenCalledWith("run-7");
    });

    it("does nothing when no active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const svc = new OrchestratorService(deps as never);
      const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(makeRun());
      const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(makeRun());

      await svc.handleCommand("LIN-1", { type: "approve-plan" });

      expect(approvePlanSpy).not.toHaveBeenCalled();
      expect(runExecutionSpy).not.toHaveBeenCalled();
    });
  });

  describe("reject-plan", () => {
    it("calls rejectPlan with the command body and source 'linear' when an active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      const run = makeRun({ id: "run-7" });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      const svc = new OrchestratorService(deps as never);
      const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(run);

      await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs more detail" });

      expect(rejectPlanSpy).toHaveBeenCalledWith("run-7", "needs more detail", "linear");
    });

    it("does nothing when no active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const svc = new OrchestratorService(deps as never);
      const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(makeRun());

      await svc.handleCommand("LIN-1", { type: "reject-plan" });

      expect(rejectPlanSpy).not.toHaveBeenCalled();
    });
  });

  describe("re-review", () => {
    it("calls runReview when an active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      const run = makeRun({ id: "run-7" });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      const svc = new OrchestratorService(deps as never);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(run);

      await svc.handleCommand("LIN-1", { type: "re-review" });

      expect(runReviewSpy).toHaveBeenCalledWith("run-7");
    });

    it("does nothing when no active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const svc = new OrchestratorService(deps as never);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

      await svc.handleCommand("LIN-1", { type: "re-review" });

      expect(runReviewSpy).not.toHaveBeenCalled();
    });
  });

  describe("pause-ai", () => {
    it("transitions the active run to AIBlocked via BLOCKED when a run exists", async () => {
      const { deps, runRepo, eventRepo } = buildDeps();
      const run = makeRun({ id: "run-7", state: RunState.Todo });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ id: "run-7", state: RunState.AIBlocked }));
      const svc = new OrchestratorService(deps as never);

      await svc.handleCommand("LIN-1", { type: "pause-ai" });

      expect(runRepo.updateState).toHaveBeenCalledWith("run-7", RunState.AIBlocked);
      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain(RunEvent.BLOCKED);
    });

    it("does nothing when no active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const svc = new OrchestratorService(deps as never);

      await svc.handleCommand("LIN-1", { type: "pause-ai" });

      expect(runRepo.updateState).not.toHaveBeenCalled();
    });
  });

  describe("resume-ai", () => {
    it("transitions the active run to Todo via RESET_TO_TODO when a run exists", async () => {
      const { deps, runRepo, eventRepo } = buildDeps();
      const run = makeRun({ id: "run-7", state: RunState.AIBlocked });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ id: "run-7", state: RunState.Todo }));
      const svc = new OrchestratorService(deps as never);

      await svc.handleCommand("LIN-1", { type: "resume-ai" });

      expect(runRepo.updateState).toHaveBeenCalledWith("run-7", RunState.Todo);
      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain(RunEvent.RESET_TO_TODO);
    });

    it("does nothing when no active run exists", async () => {
      const { deps, runRepo } = buildDeps();
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const svc = new OrchestratorService(deps as never);

      await svc.handleCommand("LIN-1", { type: "resume-ai" });

      expect(runRepo.updateState).not.toHaveBeenCalled();
    });
  });

  it("logs a warning and takes no action for 'unknown' commands", async () => {
    const { deps, logger, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "unknown", raw: "/bogus" });

    expect(logger.warn).toHaveBeenCalled();
    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});
