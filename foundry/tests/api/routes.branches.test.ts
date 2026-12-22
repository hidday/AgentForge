import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";

const workspaceDir = mkdtempSync(join(tmpdir(), "routes-branches-test-"));

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: "Test issue",
    linearIssueTitle: "Test Issue",
    linearIssueUrl: null,
    repo: "test/repo",
    branchName: "main",
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: workspaceDir,
    latestArtifactVersion: 3,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function buildApp(opts: { withRunner?: boolean } = {}) {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = {
    findByRunId: vi.fn().mockResolvedValue([]),
    findLatestByType: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({}),
  };
  const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]), create: vi.fn() };
  const mockAgentSkillRepo = {
    findById: vi.fn().mockResolvedValue(null),
    findByRepoCategoryNearTime: vi.fn().mockResolvedValue(null),
  };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    getAgentSkillRepo: vi.fn().mockReturnValue(mockAgentSkillRepo),
    answerQuestions: vi.fn(),
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveHumanReview: vi.fn(),
    handleCommand: vi.fn(),
    retryRun: vi.fn(),
    runPlanning: vi.fn(),
    runPlanRevision: vi.fn(),
    runPlanReview: vi.fn(),
    runExecution: vi.fn(),
    runReview: vi.fn(),
    runRemediation: vi.fn(),
    runManualReReview: vi.fn(),
    runManualPlanRevision: vi.fn(),
    getLinearClient: vi.fn(),
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const mockClaudeCodeRunner =
    opts.withRunner !== false
      ? { chatRun: vi.fn().mockResolvedValue({ text: "ok", durationMs: 10 }) }
      : undefined;

  const app = Fastify({ logger: false });
  registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never, undefined, {
    claudeCodeRunner: mockClaudeCodeRunner as never,
  });

  await app.ready();
  return { app, mockRunRepo, mockArtifactRepo, mockEventRepo, mockAgentSkillRepo, mockOrchestrator };
}

describe("sanitizeNote whitespace-only branch", () => {
  beforeEach(() => vi.clearAllMocks());

  it("treats a whitespace-only note as no note provided", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    mockOrchestrator.runExecution.mockResolvedValue(undefined);

    await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
      payload: { note: "   " },
    });

    expect(mockOrchestrator.approvePlan).toHaveBeenCalledWith("run-1", { note: undefined });
  });
});

describe("POST /api/runs/:id/chat - non-Error rejection from chatRun", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stringifies a non-Error throw from chatRun and still returns 500", async () => {
    const mockRunRepo = { findById: vi.fn().mockResolvedValue(makeRun()), findAll: vi.fn() };
    const mockArtifactRepo = {
      findByRunId: vi.fn().mockResolvedValue([]),
      findLatestByType: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    };
    const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]), create: vi.fn() };
    const mockOrchestrator = {
      getRunRepo: () => mockRunRepo,
      getArtifactRepo: () => mockArtifactRepo,
      getEventRepo: () => mockEventRepo,
      getAgentSkillRepo: vi.fn().mockReturnValue(null),
    };
    const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
    const mockProcessRunner = {
      getActiveProcesses: vi.fn().mockReturnValue([]),
      getProcessOutput: vi.fn().mockReturnValue(null),
    };
    const mockClaudeCodeRunner = { chatRun: vi.fn().mockRejectedValue("claude cli crashed") };

    const app = Fastify({ logger: false });
    registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never, undefined, {
      claudeCodeRunner: mockClaudeCodeRunner as never,
    });
    await app.ready();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Chat request failed" });
  });
});

describe("POST /api/runs/:id/chat - working directory fallback", () => {
  beforeEach(() => vi.clearAllMocks());

  async function buildChatApp(workingDirectory: string) {
    const mockRunRepo = {
      findById: vi.fn().mockResolvedValue(makeRun({ workingDirectory })),
      findAll: vi.fn(),
    };
    const mockArtifactRepo = {
      findByRunId: vi.fn().mockResolvedValue([]),
      findLatestByType: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    };
    const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]), create: vi.fn() };
    const mockOrchestrator = {
      getRunRepo: () => mockRunRepo,
      getArtifactRepo: () => mockArtifactRepo,
      getEventRepo: () => mockEventRepo,
      getAgentSkillRepo: vi.fn().mockReturnValue(null),
    };
    const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
    const mockProcessRunner = {
      getActiveProcesses: vi.fn().mockReturnValue([]),
      getProcessOutput: vi.fn().mockReturnValue(null),
    };
    const mockClaudeCodeRunner = { chatRun: vi.fn().mockResolvedValue({ text: "ok", durationMs: 5 }) };

    const app = Fastify({ logger: false });
    registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never, undefined, {
      claudeCodeRunner: mockClaudeCodeRunner as never,
    });
    await app.ready();
    return { app, mockClaudeCodeRunner };
  }

  it("422s when the working directory is gone and has no /.worktrees/ segment to fall back from", async () => {
    const { app } = await buildChatApp("/nonexistent/path/for/this/run");

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json().error).toContain("Working directory not found");
  });

  it("falls back to the main repo path when the worktree is gone but the main repo still exists", async () => {
    const { app, mockClaudeCodeRunner } = await buildChatApp(
      join(workspaceDir, ".worktrees", "run-1"),
    );

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(200);
    expect(mockClaudeCodeRunner.chatRun).toHaveBeenCalledWith(
      expect.objectContaining({ workingDirectory: workspaceDir }),
      "chat",
    );
  });

  it("422s when both the worktree and the fallback main repo path are gone", async () => {
    const { app } = await buildChatApp("/nonexistent/main-repo/.worktrees/run-1");

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(422);
  });
});

describe("GET /api/runs/:id/skills branch fallbacks", () => {
  beforeEach(() => vi.clearAllMocks());

  it("falls back to an empty skillIds array when the SKILL_INJECTION payload omits it", async () => {
    const { app, mockEventRepo } = await buildApp();
    mockEventRepo.findByRunId.mockResolvedValue([
      { id: "e1", eventType: "SKILL_INJECTION", payloadJson: {}, createdAt: new Date() },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });

    expect(res.statusCode).toBe(200);
    expect(res.json().injectedSkills).toEqual([]);
  });

  it("defaults shouldPersist to false and reason to '' when the distillation payload omits them", async () => {
    const { app, mockEventRepo } = await buildApp();
    mockEventRepo.findByRunId.mockResolvedValue([
      { id: "e1", eventType: "SKILL_DISTILLATION", payloadJson: {}, createdAt: new Date() },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });

    expect(res.statusCode).toBe(200);
    expect(res.json().distillationDecision).toMatchObject({ shouldPersist: false, reason: "" });
  });
});

describe("POST /api/runs/:id/actions/* non-Error rejections", () => {
  beforeEach(() => vi.clearAllMocks());

  it("approve-plan: stringifies a non-Error throw", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockRejectedValue("plain string failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain string failure" });
  });

  it("reject-plan: stringifies a non-Error throw", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.rejectPlan.mockRejectedValue({ oops: true });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/reject-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe(String({ oops: true }));
  });

  it("approve-review: stringifies a non-Error throw", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockRejectedValue(42);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "42" });
  });

  it("pause: stringifies a non-Error throw from handleCommand", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockRejectedValue("pause failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "pause failure" });
  });

  it("resume: stringifies a non-Error throw from handleCommand", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockRejectedValue("resume failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "resume failure" });
  });

  it("answer-questions: stringifies a non-Error, non-Policy/Validation throw", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.answerQuestions.mockRejectedValue("answers failure");

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "answers failure" });
  });

  it("re-review-plan: stringifies a non-Error rejection in the background catch", async () => {
    const { app, mockOrchestrator } = await buildApp();
    let reject!: (err: unknown) => void;
    mockOrchestrator.runManualReReview.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });
    reject("plain re-review failure");
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ error: "plain re-review failure" }),
      "Manual re-review failed",
    );
  });

  it("revise-plan: stringifies a non-Error rejection in the background catch", async () => {
    const { app, mockOrchestrator } = await buildApp();
    let reject!: (err: unknown) => void;
    mockOrchestrator.runManualPlanRevision.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });
    reject("plain revise failure");
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ error: "plain revise failure" }),
      "Manual plan revision failed",
    );
  });

  it("approve-plan: stringifies a non-Error rejection in the background execution catch", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    let reject!: (err: unknown) => void;
    mockOrchestrator.runExecution.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });
    reject("plain execution failure");
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ error: "plain execution failure" }),
      "Execution failed",
    );
  });

  it("re-review-plan: 400s when the orchestrator call throws synchronously (not via the background .catch)", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockImplementation(() => {
      throw new Error("synchronous re-review failure");
    });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "synchronous re-review failure" });
  });

  it("revise-plan: 400s when the orchestrator call throws synchronously (not via the background .catch)", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockImplementation(() => {
      throw new Error("synchronous revise failure");
    });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "synchronous revise failure" });
  });

  it("re-review-plan: stringifies a non-Error synchronous throw", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "plain sync re-review failure";
    });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain sync re-review failure" });
  });

  it("revise-plan: stringifies a non-Error synchronous throw", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "plain sync revise failure";
    });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain sync revise failure" });
  });

  it("retry: stringifies a non-Error rejection in the background retry catch", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun({ state: RunState.Todo }));
    let reject!: (err: unknown) => void;
    mockOrchestrator.retryRun.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });
    reject("plain retry failure");
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ error: "plain retry failure" }),
      "Retry stage failed",
    );
  });
});

describe("GET /api/runs/:id/summary additional branch fallbacks", () => {
  beforeEach(() => vi.clearAllMocks());

  it("defaults openQuestions to [] and stepCount/steps to 0/[] when the plan payload omits them", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve({ version: 1, payloadJson: { summary: "no extras" } });
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = res.json();
    expect(body.plan.openQuestions).toEqual([]);
    expect(body.plan.stepCount).toBe(0);
    expect(body.plan.steps).toEqual([]);
  });

  it("falls back to String(r) for a risk whose JSON.stringify throws (circular reference)", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve({ version: 1, payloadJson: { risks: [circular] } });
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    expect(res.json().plan.risks).toEqual([String(circular)]);
  });
});

describe("POST /api/runs/:id/actions/request-human additional branch fallbacks", () => {
  beforeEach(() => vi.clearAllMocks());

  it("omits the linear issue identifier when the run has none", async () => {
    const mockNotificationService = {
      isConfigured: vi.fn().mockReturnValue(true),
      sendHumanRequest: vi.fn().mockResolvedValue({
        slack: { attempted: false, ok: false },
        email: { attempted: false, ok: false },
      }),
    };
    const mockRunRepo = {
      findById: vi.fn().mockResolvedValue(makeRun({ linearIssueIdentifier: null })),
      findAll: vi.fn(),
    };
    const mockArtifactRepo = {
      findByRunId: vi.fn().mockResolvedValue([]),
      findLatestByType: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    };
    const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]), create: vi.fn().mockResolvedValue({}) };
    const mockOrchestrator = {
      getRunRepo: () => mockRunRepo,
      getArtifactRepo: () => mockArtifactRepo,
      getEventRepo: () => mockEventRepo,
      getAgentSkillRepo: vi.fn().mockReturnValue(null),
    };
    const mockEmitter = { on: vi.fn(), off: vi.fn() };
    const mockProcessRunner = {
      getActiveProcesses: vi.fn().mockReturnValue([]),
      getProcessOutput: vi.fn().mockReturnValue(null),
    };
    const app = Fastify({ logger: false });
    registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never, undefined, {
      notificationService: mockNotificationService as never,
    });
    await app.ready();

    await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "help" },
    });

    expect(mockNotificationService.sendHumanRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        linearIssue: expect.objectContaining({ identifier: undefined }),
      }),
    );
  });

  it("does not debounce when prior HUMAN_REQUESTED events are a different type or outside the window", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    const veryOld = new Date(Date.now() - 1000 * 60 * 60 * 24 * 365);
    mockEventRepo.findByRunId.mockResolvedValue([
      { eventType: "OTHER_EVENT", createdAt: new Date(), payloadJson: { reason: "other" } },
      { eventType: "HUMAN_REQUESTED", createdAt: veryOld, payloadJson: { reason: "other" } },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "help" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().debounced).toBe(false);
  });
});

describe("GET /api/linear/pending and POST /api/linear/ingest non-Error rejections", () => {
  beforeEach(() => vi.clearAllMocks());

  it("pending: stringifies a non-Error throw from discoverPendingIssues", async () => {
    const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
    const mockArtifactRepo = { findByRunId: vi.fn(), findLatestByType: vi.fn(), create: vi.fn() };
    const mockEventRepo = { findByRunId: vi.fn(), create: vi.fn() };
    const mockOrchestrator = {
      getRunRepo: () => mockRunRepo,
      getArtifactRepo: () => mockArtifactRepo,
      getEventRepo: () => mockEventRepo,
      getAgentSkillRepo: vi.fn().mockReturnValue(null),
    };
    const mockEmitter = { on: vi.fn(), off: vi.fn() };
    const mockProcessRunner = { getActiveProcesses: vi.fn().mockReturnValue([]), getProcessOutput: vi.fn().mockReturnValue(null) };
    const mockLinearPollService = {
      discoverPendingIssues: vi.fn().mockRejectedValue("pending failure"),
      startRunsForIssues: vi.fn().mockRejectedValue("ingest failure"),
    };
    const app = Fastify({ logger: false });
    registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never, mockLinearPollService as never);
    await app.ready();

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "pending failure" });

    const res2 = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });
    expect(res2.statusCode).toBe(500);
    expect(res2.json()).toEqual({ error: "ingest failure" });
  });
});
