import { describe, it, expect, vi, beforeEach } from "vitest";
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

interface TestStore {
  runs: Map<string, Run>;
}

function buildDeps(store: TestStore) {
  const runRepo = {
    findById: vi.fn().mockImplementation((id: string) => Promise.resolve(store.runs.get(id) ?? null)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((id: string, newState: RunState) => {
      const run = store.runs.get(id);
      if (!run) return Promise.reject(new Error(`Run not found: ${id}`));
      const updated = { ...run, state: newState };
      store.runs.set(id, updated);
      return Promise.resolve(updated);
    }),
    update: vi.fn().mockImplementation((id: string, data: Partial<Run>) => {
      const run = store.runs.get(id);
      if (!run) return Promise.reject(new Error(`Run not found: ${id}`));
      const updated = { ...run, ...data };
      store.runs.set(id, updated);
      return Promise.resolve(updated);
    }),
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
  };

  const githubClient = { getPRDiff: vi.fn() };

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
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    linearSync,
    githubSync,
    logger,
  };
}

function makeCommand(type: LinearCommand["type"], overrides: Record<string, unknown> = {}): LinearCommand {
  return { type, ...overrides } as LinearCommand;
}

describe("OrchestratorService.handleLinearWebhook", () => {
  it("'issue.created' is a no-op (does not throw, does not dispatch a command)", async () => {
    const store: TestStore = { runs: new Map() };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });

    expect(spy).not.toHaveBeenCalled();
  });

  it("'issue.updated' is a no-op", async () => {
    const store: TestStore = { runs: new Map() };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" });

    expect(spy).not.toHaveBeenCalled();
  });

  it("an unrecognised action is also a no-op and does not throw", async () => {
    const store: TestStore = { runs: new Map() };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await expect(
      svc.handleLinearWebhook({ action: "issue.deleted", issueId: "LIN-1" }),
    ).resolves.toBeUndefined();
    expect(spy).not.toHaveBeenCalled();
  });

  it("'comment.command' with a command dispatches to handleCommand", async () => {
    const store: TestStore = { runs: new Map() };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);
    const command = makeCommand("unknown");

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1", command });

    expect(spy).toHaveBeenCalledWith("LIN-1", command);
  });

  it("'comment.command' without a command payload does NOT dispatch to handleCommand", async () => {
    const store: TestStore = { runs: new Map() };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(spy).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.handleCommand", () => {
  describe("ai-plan / run-ai", () => {
    it("'ai-plan' calls startRun with the issueId", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

      await svc.handleCommand("LIN-1", makeCommand("ai-plan"));

      expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
    });

    it("'run-ai' also calls startRun with the issueId", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      const startRunSpy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

      await svc.handleCommand("LIN-1", makeCommand("run-ai"));

      expect(startRunSpy).toHaveBeenCalledWith("LIN-1");
    });
  });

  describe("approve-plan", () => {
    it("approves the plan and runs execution when an active run exists", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      const run = makeRun({ id: "run-5" });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      const approveSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(run);
      const execSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(run);

      await svc.handleCommand("LIN-1", makeCommand("approve-plan"));

      expect(approveSpy).toHaveBeenCalledWith("run-5");
      expect(execSpy).toHaveBeenCalledWith("run-5");
    });

    it("does nothing when there is no active run for the issue", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const approveSpy = vi.spyOn(svc, "approvePlan");
      const execSpy = vi.spyOn(svc, "runExecution");

      await svc.handleCommand("LIN-1", makeCommand("approve-plan"));

      expect(approveSpy).not.toHaveBeenCalled();
      expect(execSpy).not.toHaveBeenCalled();
    });
  });

  describe("reject-plan", () => {
    it("rejects the plan with the command body and source 'linear' when an active run exists", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      const run = makeRun({ id: "run-5" });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      const rejectSpy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(run);

      await svc.handleCommand("LIN-1", makeCommand("reject-plan", { body: "needs more tests" }));

      expect(rejectSpy).toHaveBeenCalledWith("run-5", "needs more tests", "linear");
    });

    it("does nothing when there is no active run", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const rejectSpy = vi.spyOn(svc, "rejectPlan");

      await svc.handleCommand("LIN-1", makeCommand("reject-plan", { body: "x" }));

      expect(rejectSpy).not.toHaveBeenCalled();
    });
  });

  describe("re-review", () => {
    it("triggers runReview when an active run exists", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      const run = makeRun({ id: "run-5" });
      runRepo.findActiveByIssueId.mockResolvedValue(run);
      const reviewSpy = vi.spyOn(svc, "runReview").mockResolvedValue(run);

      await svc.handleCommand("LIN-1", makeCommand("re-review"));

      expect(reviewSpy).toHaveBeenCalledWith("run-5");
    });

    it("does nothing when there is no active run", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);
      const reviewSpy = vi.spyOn(svc, "runReview");

      await svc.handleCommand("LIN-1", makeCommand("re-review"));

      expect(reviewSpy).not.toHaveBeenCalled();
    });
  });

  describe("pause-ai", () => {
    it("transitions the active run to AIBlocked via BLOCKED, recording the event", async () => {
      const store: TestStore = { runs: new Map() };
      const run = makeRun({ id: "run-5", state: RunState.Todo });
      store.runs.set("run-5", run);
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(run);

      await svc.handleCommand("LIN-1", makeCommand("pause-ai"));

      expect(store.runs.get("run-5")?.state).toBe(RunState.AIBlocked);
      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain(RunEvent.BLOCKED);
    });

    it("does nothing when there is no active run", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);

      await svc.handleCommand("LIN-1", makeCommand("pause-ai"));

      expect(eventRepo.create).not.toHaveBeenCalled();
    });
  });

  describe("resume-ai", () => {
    it("transitions the active run back to Todo via RESET_TO_TODO", async () => {
      const store: TestStore = { runs: new Map() };
      const run = makeRun({ id: "run-5", state: RunState.HumanClarificationNeeded });
      store.runs.set("run-5", run);
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(run);

      await svc.handleCommand("LIN-1", makeCommand("resume-ai"));

      expect(store.runs.get("run-5")?.state).toBe(RunState.Todo);
      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain(RunEvent.RESET_TO_TODO);
    });

    it("does nothing when there is no active run", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, runRepo, eventRepo } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);
      runRepo.findActiveByIssueId.mockResolvedValue(null);

      await svc.handleCommand("LIN-1", makeCommand("resume-ai"));

      expect(eventRepo.create).not.toHaveBeenCalled();
    });
  });

  describe("unknown", () => {
    it("logs a warning and performs no state change", async () => {
      const store: TestStore = { runs: new Map() };
      const { deps, eventRepo, logger } = buildDeps(store);
      const svc = new OrchestratorService(deps as never);

      await svc.handleCommand("LIN-1", makeCommand("unknown"));

      expect(eventRepo.create).not.toHaveBeenCalled();
      const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find((call: unknown[]) =>
        typeof call[1] === "string" && (call[1] as string).includes("Unknown command"),
      );
      expect(warnCall).toBeDefined();
    });
  });
});
