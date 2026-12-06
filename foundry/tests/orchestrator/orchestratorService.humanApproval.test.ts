import { describe, it, expect, vi, afterEach } from "vitest";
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
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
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
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn().mockResolvedValue("main") };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(null),
    getDefaultRepo: vi.fn().mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 10,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    }),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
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
    eventRepo,
    linearClient,
    gitService,
    logger,
  };
}

describe("OrchestratorService.approveHumanReview", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("runs distillation, transitions to Done, posts a comment, cleans up the worktree, and updates skill metrics on success", async () => {
    const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockResolvedValue({ id: "skill-1", successCount: 1, failureCount: 0, utilityScore: 1 }),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const { deps, runRepo, eventRepo, linearClient, gitService } = buildDeps({
      distillationAgent,
      agentSkillRepo,
    });
    const svc = new OrchestratorService(deps as never);

    const run = makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/worktree" });
    runRepo.findById.mockResolvedValue(run);
    const doneRun = makeRun({ state: RunState.Done, workingDirectory: "/tmp/worktree" });
    runRepo.updateState.mockResolvedValue(doneRun);

    // Different main repo path than the run's worktree -- cleanup should fire.
    gitService.resolveMainRepoPath.mockReturnValue("/tmp/main-repo");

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

    expect(distillationAgent.run).toHaveBeenCalledWith("run-1", run);

    const eventCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.HUMAN_APPROVED,
    );
    expect(eventCall).toBeDefined();
    expect((eventCall![0] as { source: string }).source).toBe("human");

    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.Done);

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("Human review approved");

    // Cleanup fired because resolveMainRepoPath differs from the run's workingDirectory.
    expect(gitService.removeWorktree).toHaveBeenCalledWith("/tmp/main-repo", "/tmp/worktree");

    // Skill metrics updated for success.
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith({
      id: "skill-1",
      successCount: 1,
      failureCount: 0,
      utilityScore: 1,
    });

    expect(result).toBe(doneRun);
  });

  it("swallows a distillation agent failure and still completes the run", async () => {
    const distillationAgent = { run: vi.fn().mockRejectedValue(new Error("distillation blew up")) };
    const { deps, runRepo, logger } = buildDeps({ distillationAgent });
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

    const result = await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distillation blew up" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
    expect(result.state).toBe(RunState.Done);
  });

  it("works without a configured distillation agent", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

    await expect(svc.approveHumanReview("run-1")).resolves.toMatchObject({ state: RunState.Done });
  });

  it("does not clean up the worktree when the resolved main repo path equals the run's workingDirectory", async () => {
    const { deps, runRepo, gitService } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ workingDirectory: "/tmp/main" }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done, workingDirectory: "/tmp/main" }));
    gitService.resolveMainRepoPath.mockReturnValue("/tmp/main");

    await svc.approveHumanReview("run-1");

    expect(gitService.removeWorktree).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService skill metrics", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does nothing when no agentSkillRepo is configured", async () => {
    const { deps, runRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));

    // No throw, no skill calls -- nothing to assert on besides successful completion.
    await expect(svc.approveHumanReview("run-1")).resolves.toBeDefined();
  });

  it("does nothing when there are no SKILL_INJECTION events for the run", async () => {
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, eventRepo } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    eventRepo.findByRunId.mockResolvedValue([]);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
  });

  it("dedupes skill IDs injected across multiple planning passes and increments failure on a failed run", async () => {
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockResolvedValue({ id: "skill-1", successCount: 0, failureCount: 5, utilityScore: 0.1 }),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const { deps, runRepo, eventRepo } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    // answerQuestions with CLARIFICATION_EXHAUSTED transitions to Failed, which
    // also triggers cleanupRunWorktree + updateSkillMetrics(run.id, false).
    const run = { ...makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }) };
    runRepo.findById.mockResolvedValue(run);

    const planArtifact = {
      id: "plan-1",
      runId: "run-1",
      type: "Plan" as const,
      version: 1,
      payloadJson: {
        planVersion: 1,
        summary: "s",
        requirementsTraceability: "",
        assumptions: [],
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
        risks: [],
        steps: [],
        testPlan: "t",
        confidence: 0.5,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "Plan") return Promise.resolve(planArtifact);
      if (type === "TaskBundle")
        return Promise.resolve({
          id: "tb-1",
          runId: "run-1",
          type: "TaskBundle" as const,
          version: 1,
          payloadJson: {
            issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
            repo: {
              name: "test-repo",
              defaultBranch: "main",
              workingBranch: "ai/run-1",
              repoPath: "/tmp",
              allowedPaths: [],
              protectedPaths: [],
            },
            constraints: {
              requiredChecks: [],
              maxFilesChanged: 10,
              maxDiffLines: 500,
              forbiddenPatterns: [],
              mustNotTouch: [],
            },
            definitionOfDone: [],
          },
          rawText: "{}",
          createdAt: new Date(),
        });
      return Promise.resolve(null);
    });

    deps.plannerAgent.run.mockResolvedValue({
      planVersion: 2,
      summary: "s",
      requirementsTraceability: "",
      assumptions: [],
      openQuestions: [{ id: "q1", question: "Still required?", requiredForExecution: true }],
      risks: [],
      steps: [],
      testPlan: "t",
      confidence: 0.5,
    });

    const planningRun = makeRun({ state: RunState.Planning, planVersion: 2 });
    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const failedRun = makeRun({ state: RunState.Failed, planVersion: 2, workingDirectory: "/tmp/elsewhere" });
    runRepo.update.mockResolvedValue({ ...planningRun, planVersion: 2 });
    runRepo.updateState
      .mockResolvedValueOnce(planningRun)
      .mockResolvedValueOnce(planReviewRun)
      .mockResolvedValueOnce(failedRun);

    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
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
      { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e4", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e5", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
    ]);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still confused" }]);

    expect(result.state).toBe(RunState.Failed);
    // Deduped: only one call per unique skill ID, even though it appeared in two events.
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledTimes(1);
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith({
      id: "skill-1",
      successCount: 0,
      failureCount: 5,
      utilityScore: 0.1,
    });
  });

  it("logs a warning and continues when updating a skill's metric throws", async () => {
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockRejectedValue(new Error("db down")),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, runRepo, eventRepo, logger } = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-x"] },
        createdAt: new Date(),
      },
    ]);

    await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-x", error: "db down" }),
      "Failed to update skill metric",
    );
    expect(agentSkillRepo.archiveIfLowUtility).not.toHaveBeenCalled();
  });
});
