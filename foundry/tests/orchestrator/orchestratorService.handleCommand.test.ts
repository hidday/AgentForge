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
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.AIBlocked,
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

interface Store {
  run: Run;
}

function buildDeps(store: Store) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve(store.run)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.run = { ...store.run, state: newState };
      return Promise.resolve(store.run);
    }),
    update: vi.fn().mockImplementation((_id: string, patch: Partial<Run>) => {
      store.run = { ...store.run, ...patch };
      return Promise.resolve(store.run);
    }),
  };
  const artifactRepo = { create: vi.fn(), findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const eventRepo = { create: vi.fn().mockResolvedValue({ id: "event-new" }), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = { getIssue: vi.fn(), postComment: vi.fn().mockResolvedValue(undefined) };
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
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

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
    },
    runRepo,
    eventRepo,
    linearSync,
    githubSync,
    logger,
  };
}

describe("OrchestratorService.handleCommand", () => {
  it.each([["ai-plan"], ["run-ai"]] as const)(
    "starts a run for the %s command",
    async (type) => {
      const store: Store = { run: makeRun() };
      const { deps } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type } as LinearCommand);

      expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
    },
  );

  describe("approve-plan", () => {
    it("approves and immediately executes the active run for the issue", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(store.run);
      const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(store.run);
      const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "approve-plan" });

      expect(approvePlanSpy).toHaveBeenCalledWith("run-1");
      expect(runExecutionSpy).toHaveBeenCalledWith("run-1");
    });

    it("does nothing when there is no active run for the issue", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(store.run);
      const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "approve-plan" });

      expect(approvePlanSpy).not.toHaveBeenCalled();
      expect(runExecutionSpy).not.toHaveBeenCalled();
    });
  });

  describe("reject-plan", () => {
    it("rejects the active run's plan with the command body from Linear", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(store.run);
      const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs more detail" });

      expect(rejectPlanSpy).toHaveBeenCalledWith("run-1", "needs more detail", "linear");
    });

    it("does nothing when there is no active run for the issue", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "reject-plan" });

      expect(rejectPlanSpy).not.toHaveBeenCalled();
    });
  });

  describe("re-review", () => {
    it("triggers a code review re-run for the active run", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(store.run);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "re-review" });

      expect(runReviewSpy).toHaveBeenCalledWith("run-1");
    });

    it("does nothing when there is no active run for the issue", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "re-review" });

      expect(runReviewSpy).not.toHaveBeenCalled();
    });
  });

  describe("pause-ai", () => {
    it("transitions the active run to AIBlocked via a BLOCKED event from a user command", async () => {
      const store: Store = { run: makeRun({ state: RunState.Implementing }) };
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(store.run);

      const result = await svc.handleCommand("LIN-1", { type: "pause-ai" });

      expect(eventRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: RunEvent.BLOCKED, source: "user-command" }),
      );
      expect(store.run.state).toBe(RunState.AIBlocked);
      expect(result).toBeUndefined();
    });

    it("does nothing when there is no active run for the issue", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);

      await svc.handleCommand("LIN-1", { type: "pause-ai" });

      expect(eventRepo.create).not.toHaveBeenCalled();
    });
  });

  describe("resume-ai", () => {
    it("transitions the active run back to Todo via a RESET_TO_TODO event", async () => {
      const store: Store = { run: makeRun({ state: RunState.AIBlocked }) };
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(store.run);

      await svc.handleCommand("LIN-1", { type: "resume-ai" });

      expect(eventRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: RunEvent.RESET_TO_TODO, source: "user-command" }),
      );
      expect(store.run.state).toBe(RunState.Todo);
    });

    it("does nothing when there is no active run for the issue", async () => {
      const store: Store = { run: makeRun() };
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);

      await svc.handleCommand("LIN-1", { type: "resume-ai" });

      expect(eventRepo.create).not.toHaveBeenCalled();
    });
  });

  it("logs a warning and takes no action for an unknown command", async () => {
    const store: Store = { run: makeRun() };
    const { deps, runRepo, eventRepo, logger } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(store.run);

    await svc.handleCommand("LIN-1", { type: "unknown", raw: "/whatever" });

    expect(logger.warn).toHaveBeenCalledWith(
      { issueId: "LIN-1", command: { type: "unknown", raw: "/whatever" } },
      "Unknown command received",
    );
    expect(startRunSpy).not.toHaveBeenCalled();
    expect(runRepo.findActiveByIssueId).not.toHaveBeenCalled();
    expect(eventRepo.create).not.toHaveBeenCalled();
  });
});
