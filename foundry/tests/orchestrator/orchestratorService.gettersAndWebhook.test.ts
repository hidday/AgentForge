import { describe, it, expect, vi, beforeEach } from "vitest";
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
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) =>
      Promise.resolve(makeRun({ state })),
    ),
    update: vi.fn().mockResolvedValue(makeRun()),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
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
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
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
    postExecutionReportUpdate: vi.fn(),
  };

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

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  return {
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
  };
}

describe("OrchestratorService getters", () => {
  it("expose the injected repositories and clients unchanged", () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);

    expect(svc.getRunRepo()).toBe(deps.runRepo);
    expect(svc.getArtifactRepo()).toBe(deps.artifactRepo);
    expect(svc.getEventRepo()).toBe(deps.eventRepo);
    expect(svc.getLinearClient()).toBe(deps.linearClient);
  });

  it("getAgentSkillRepo returns undefined when not configured", () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });

  it("getAgentSkillRepo returns the configured repository", () => {
    const agentSkillRepo = { findTopKByRelevance: vi.fn() };
    const deps = buildDeps({ agentSkillRepo });
    const svc = new OrchestratorService(deps as never);
    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
  });
});

describe("OrchestratorService.handleLinearWebhook", () => {
  beforeEach(() => vi.clearAllMocks());

  it("issue.created is a no-op beyond logging", async () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });

    expect(deps.logger.info).toHaveBeenCalledWith(
      { action: "issue.created", issueId: "LIN-1" },
      "Handling Linear webhook",
    );
    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it("issue.updated is a no-op beyond logging", async () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it("an unrecognised action falls through without calling handleCommand", async () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "something.else", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });

  it("comment.command with a command delegates to handleCommand", async () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    const command = { type: "ai-plan" as const };
    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1", command });

    expect(handleCommandSpy).toHaveBeenCalledWith("LIN-1", command);
  });

  it("comment.command without a command does not call handleCommand", async () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const handleCommandSpy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(handleCommandSpy).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.handleCommand", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["ai-plan", "run-ai"] as const)("%s delegates to startRun", async (type) => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type });

    expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
  });

  it("approve-plan approves and starts execution when an active run exists", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(makeRun({ id: "run-42" }));
    const svc = new OrchestratorService(deps as never);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(makeRun());
    const runExecutionSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(approvePlanSpy).toHaveBeenCalledWith("run-42");
    expect(runExecutionSpy).toHaveBeenCalledWith("run-42");
  });

  it("approve-plan does nothing when there is no active run", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);
    const approvePlanSpy = vi.spyOn(svc, "approvePlan");
    const runExecutionSpy = vi.spyOn(svc, "runExecution");

    await svc.handleCommand("LIN-1", { type: "approve-plan" });

    expect(approvePlanSpy).not.toHaveBeenCalled();
    expect(runExecutionSpy).not.toHaveBeenCalled();
  });

  it("reject-plan delegates to rejectPlan with the command body and 'linear' source when a run exists", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(makeRun({ id: "run-42" }));
    const svc = new OrchestratorService(deps as never);
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs more detail" });

    expect(rejectPlanSpy).toHaveBeenCalledWith("run-42", "needs more detail", "linear");
  });

  it("reject-plan does nothing when there is no active run", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);
    const rejectPlanSpy = vi.spyOn(svc, "rejectPlan");

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "x" });

    expect(rejectPlanSpy).not.toHaveBeenCalled();
  });

  it("re-review delegates to runReview when a run exists", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(makeRun({ id: "run-42" }));
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "re-review" });

    expect(runReviewSpy).toHaveBeenCalledWith("run-42");
  });

  it("re-review does nothing when there is no active run", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);
    const runReviewSpy = vi.spyOn(svc, "runReview");

    await svc.handleCommand("LIN-1", { type: "re-review" });

    expect(runReviewSpy).not.toHaveBeenCalled();
  });

  it("pause-ai transitions an active run to AIBlocked via BLOCKED", async () => {
    const deps = buildDeps();
    const activeRun = makeRun({ id: "run-42", state: RunState.Implementing });
    deps.runRepo.findActiveByIssueId.mockResolvedValue(activeRun);
    deps.runRepo.updateState.mockResolvedValue(makeRun({ id: "run-42", state: RunState.AIBlocked }));
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });

    expect(deps.runRepo.updateState).toHaveBeenCalledWith("run-42", RunState.AIBlocked);
    expect(deps.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-42", eventType: "BLOCKED", source: "user-command" }),
    );
  });

  it("pause-ai does nothing when there is no active run", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "pause-ai" });

    expect(deps.runRepo.updateState).not.toHaveBeenCalled();
  });

  it("resume-ai transitions a blocked run back to Todo via RESET_TO_TODO", async () => {
    const deps = buildDeps();
    const activeRun = makeRun({ id: "run-42", state: RunState.AIBlocked });
    deps.runRepo.findActiveByIssueId.mockResolvedValue(activeRun);
    deps.runRepo.updateState.mockResolvedValue(makeRun({ id: "run-42", state: RunState.Todo }));
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(deps.runRepo.updateState).toHaveBeenCalledWith("run-42", RunState.Todo);
    expect(deps.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-42",
        eventType: "RESET_TO_TODO",
        source: "user-command",
      }),
    );
  });

  it("resume-ai does nothing when there is no active run", async () => {
    const deps = buildDeps();
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "resume-ai" });

    expect(deps.runRepo.updateState).not.toHaveBeenCalled();
  });

  it("an invalid transition for pause-ai/resume-ai rejects instead of silently succeeding", async () => {
    const deps = buildDeps();
    // Done has no outgoing BLOCKED transition in the state machine.
    const activeRun = makeRun({ id: "run-42", state: RunState.Done });
    deps.runRepo.findActiveByIssueId.mockResolvedValue(activeRun);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.handleCommand("LIN-1", { type: "pause-ai" })).rejects.toThrow(
      /No transition from state "Done" for event "BLOCKED"/,
    );
  });

  it("unknown command logs a warning and performs no side effects", async () => {
    const deps = buildDeps();
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "unknown", raw: "/bogus" });

    expect(deps.logger.warn).toHaveBeenCalledWith(
      { issueId: "LIN-1", command: { type: "unknown", raw: "/bogus" } },
      "Unknown command received",
    );
    expect(deps.runRepo.findActiveByIssueId).not.toHaveBeenCalled();
  });
});
