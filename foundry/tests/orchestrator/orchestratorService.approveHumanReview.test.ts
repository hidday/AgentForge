import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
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
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: "codex",
    remediationRuntime: null,
    workingDirectory: "/tmp/worktree",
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
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-new" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn(),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn() };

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
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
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
    gitService,
    logger,
    dashboardEmitter,
  };
}

describe("OrchestratorService.approveHumanReview", () => {
  describe("distillation (best-effort)", () => {
    it("completes normally when there is no distillationAgent configured", async () => {
      const { deps, runRepo, linearClient } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

      const result = await svc.approveHumanReview("run-1");

      expect(linearClient.postComment).toHaveBeenCalledWith(
        "LIN-1",
        expect.stringContaining("Done"),
      );
      expect(result.state).toBe(RunState.Done);
    });

    it("invokes the distillation agent with the runId and run when configured", async () => {
      const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
      const { deps, runRepo } = buildDeps({ distillationAgent });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

      await svc.approveHumanReview("run-1");

      expect(distillationAgent.run).toHaveBeenCalledWith("run-1", run);
    });

    it("swallows a distillation agent failure and still completes the approval", async () => {
      const distillationAgent = {
        run: vi.fn().mockRejectedValue(new Error("distillation blew up")),
      };
      const { deps, runRepo, linearClient, logger } = buildDeps({ distillationAgent });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

      const result = await svc.approveHumanReview("run-1");

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", error: "distillation blew up" }),
        expect.stringContaining("Distillation agent failed"),
      );
      expect(linearClient.postComment).toHaveBeenCalled();
      expect(result.state).toBe(RunState.Done);
    });

    it("stringifies a non-Error rejection from the distillation agent", async () => {
      const distillationAgent = { run: vi.fn().mockRejectedValue("distillation blew up") };
      const { deps, runRepo, logger } = buildDeps({ distillationAgent });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

      const result = await svc.approveHumanReview("run-1");

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", error: "distillation blew up" }),
        expect.stringContaining("Distillation agent failed"),
      );
      expect(result.state).toBe(RunState.Done);
    });
  });

  describe("state transition and worktree cleanup", () => {
    it("transitions to Done and removes the worktree when it differs from the main repo path", async () => {
      const { deps, runRepo, gitService } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ workingDirectory: "/tmp/worktree" });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
      gitService.resolveMainRepoPath.mockReturnValue("/tmp/main-repo");

      await svc.approveHumanReview("run-1");

      expect(gitService.removeWorktree).toHaveBeenCalledWith("/tmp/main-repo", "/tmp/worktree");
    });

    it("does not remove the worktree when the working directory IS the main repo path", async () => {
      const { deps, runRepo, gitService } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ workingDirectory: "/tmp/main-repo" });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue({ ...run, state: RunState.Done });
      gitService.resolveMainRepoPath.mockReturnValue("/tmp/main-repo");

      await svc.approveHumanReview("run-1");

      expect(gitService.removeWorktree).not.toHaveBeenCalled();
    });
  });

  describe("skill metrics on completion", () => {
    it("increments success metrics for skills injected during planning", async () => {
      const agentSkillRepo = {
        findTopKByRelevance: vi.fn(),
        incrementSuccess: vi.fn().mockResolvedValue({ id: "skill-1" }),
        incrementFailure: vi.fn(),
        archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
      };
      const { deps, runRepo, eventRepo } = buildDeps({ agentSkillRepo });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      const doneRun = makeRun({ state: RunState.Done });
      runRepo.updateState.mockResolvedValue(doneRun);

      eventRepo.findByRunId.mockResolvedValue([
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1", "skill-2"] },
          createdAt: new Date(),
        },
        {
          id: "e2",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1"] },
          createdAt: new Date(),
        },
        // Malformed/legacy event with no skillIds -- must fall back to an empty
        // list rather than throwing.
        {
          id: "e3",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: {},
          createdAt: new Date(),
        },
      ]);

      await svc.approveHumanReview("run-1");

      // skill-1 appears in two injection events but must only be updated once (deduped).
      expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
      expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
      expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-2");
      expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
      expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
    });

    it("does nothing when agentSkillRepo is not configured", async () => {
      const { deps, runRepo, eventRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

      await svc.approveHumanReview("run-1");

      // No agentSkillRepo was configured, so findByRunId inside updateSkillMetrics
      // should never be invoked (it early-returns before looking at events).
      expect(eventRepo.findByRunId).not.toHaveBeenCalled();
    });

    it("does nothing when there were no SKILL_INJECTION events for the run", async () => {
      const agentSkillRepo = {
        findTopKByRelevance: vi.fn(),
        incrementSuccess: vi.fn(),
        incrementFailure: vi.fn(),
        archiveIfLowUtility: vi.fn(),
      };
      const { deps, runRepo, eventRepo } = buildDeps({ agentSkillRepo });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
      eventRepo.findByRunId.mockResolvedValue([]);

      await svc.approveHumanReview("run-1");

      expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
      expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    });

    it("logs a warning and continues when updating a skill metric fails", async () => {
      const agentSkillRepo = {
        findTopKByRelevance: vi.fn(),
        incrementSuccess: vi.fn().mockRejectedValue(new Error("db down")),
        incrementFailure: vi.fn(),
        archiveIfLowUtility: vi.fn(),
      };
      const { deps, runRepo, eventRepo, logger } = buildDeps({ agentSkillRepo });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
      eventRepo.findByRunId.mockResolvedValue([
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1"] },
          createdAt: new Date(),
        },
      ]);

      const result = await svc.approveHumanReview("run-1");

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", skillId: "skill-1", error: "db down" }),
        "Failed to update skill metric",
      );
      expect(agentSkillRepo.archiveIfLowUtility).not.toHaveBeenCalled();
      // The failure in best-effort metric tracking must not break the approval itself.
      expect(result.state).toBe(RunState.Done);
    });
  });
});
