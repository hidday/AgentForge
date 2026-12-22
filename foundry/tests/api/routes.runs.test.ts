import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: "Test issue",
    linearIssueTitle: "Test Issue",
    linearIssueUrl: "https://linear.app/team/issue/ENG-42",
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
    workingDirectory: "/tmp/does-not-matter",
    latestArtifactVersion: 3,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    ...overrides,
  };
}

interface BuildOpts {
  notificationService?: Record<string, unknown> | undefined;
  debounceHours?: number;
  uiBaseUrl?: string;
}

async function buildApp(opts: BuildOpts = {}) {
  const mockRunRepo = {
    findById: vi.fn(),
    findAll: vi.fn().mockResolvedValue([]),
  };
  const mockArtifactRepo = {
    findByRunId: vi.fn().mockResolvedValue([]),
    findLatestByType: vi.fn().mockResolvedValue(null),
    create: vi.fn(),
  };
  const mockEventRepo = {
    findByRunId: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockResolvedValue({}),
  };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    getAgentSkillRepo: vi.fn().mockReturnValue(null),
    answerQuestions: vi.fn(),
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveHumanReview: vi.fn(),
    handleCommand: vi.fn(),
    retryRun: vi.fn().mockResolvedValue(undefined),
    runPlanning: vi.fn().mockResolvedValue(undefined),
    runPlanRevision: vi.fn().mockResolvedValue(undefined),
    runPlanReview: vi.fn().mockResolvedValue(undefined),
    runExecution: vi.fn().mockResolvedValue(undefined),
    runReview: vi.fn().mockResolvedValue(undefined),
    runRemediation: vi.fn().mockResolvedValue(undefined),
    runManualReReview: vi.fn().mockResolvedValue(undefined),
    runManualPlanRevision: vi.fn().mockResolvedValue(undefined),
    getLinearClient: vi.fn(),
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never, undefined, {
    notificationService: opts.notificationService as never,
    debounceHours: opts.debounceHours,
    uiBaseUrl: opts.uiBaseUrl,
  });

  await app.ready();
  return { app, mockRunRepo, mockArtifactRepo, mockEventRepo, mockOrchestrator, mockEmitter };
}

describe("GET /api/runs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns all runs with no state filter", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findAll.mockResolvedValue([makeRun()]);

    const res = await app.inject({ method: "GET", url: "/api/runs" });

    expect(res.statusCode).toBe(200);
    expect(mockRunRepo.findAll).toHaveBeenCalledWith(undefined);
    expect(res.json().runs).toHaveLength(1);
  });

  it("forwards the state querystring filter to the repo", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findAll.mockResolvedValue([]);

    const res = await app.inject({ method: "GET", url: "/api/runs?state=Done" });

    expect(res.statusCode).toBe(200);
    expect(mockRunRepo.findAll).toHaveBeenCalledWith("Done");
  });
});

describe("GET /api/runs/:id", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run does not exist", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing" });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Run not found" });
  });

  it("returns the run plus its artifacts and events when found", async () => {
    const { app, mockRunRepo, mockArtifactRepo, mockEventRepo } = await buildApp();
    const run = makeRun();
    mockRunRepo.findById.mockResolvedValue(run);
    mockArtifactRepo.findByRunId.mockResolvedValue([{ id: "a1" }]);
    mockEventRepo.findByRunId.mockResolvedValue([{ id: "e1" }]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.run.id).toBe("run-1");
    expect(body.artifacts).toEqual([{ id: "a1" }]);
    expect(body.events).toEqual([{ id: "e1" }]);
    expect(mockArtifactRepo.findByRunId).toHaveBeenCalledWith("run-1");
    expect(mockEventRepo.findByRunId).toHaveBeenCalledWith("run-1");
  });
});

describe("GET /api/runs/:id/artifacts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run does not exist", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/artifacts" });

    expect(res.statusCode).toBe(404);
  });

  it("returns the run's artifacts when found", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findByRunId.mockResolvedValue([{ id: "a1" }, { id: "a2" }]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/artifacts" });

    expect(res.statusCode).toBe(200);
    expect(res.json().artifacts).toHaveLength(2);
  });
});

describe("GET /api/runs/:id/events", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run does not exist", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/events" });

    expect(res.statusCode).toBe(404);
  });

  it("returns the run's events when found", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([{ id: "e1" }]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/events" });

    expect(res.statusCode).toBe(200);
    expect(res.json().events).toEqual([{ id: "e1" }]);
  });
});

describe("POST /api/runs/:id/actions/approve-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("approves the plan, kicks off execution in the background, and returns the new state", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    mockOrchestrator.runExecution.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
      payload: { note: "  looks good  " },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, state: RunState.Implementing });
    expect(mockOrchestrator.approvePlan).toHaveBeenCalledWith("run-1", { note: "looks good" });
    expect(mockOrchestrator.runExecution).toHaveBeenCalledWith("run-1", { note: "looks good" });
  });

  it("returns 400 and the error message when approvePlan rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockRejectedValue(new Error("wrong state"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "wrong state" });
  });

  it("logs (but does not fail the request) when the background execution rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    let rejectExecution!: (err: Error) => void;
    mockOrchestrator.runExecution.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectExecution = reject;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });
    expect(res.statusCode).toBe(200);

    rejectExecution(new Error("execution blew up"));
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "execution blew up" }),
      "Execution failed",
    );
  });
});

describe("POST /api/runs/:id/actions/reject-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects with default mode 'iterate' and no context when body is empty", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.rejectPlan.mockResolvedValue(makeRun({ state: RunState.Planning }));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/reject-plan" });

    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "api", "iterate");
  });

  it("400s when context is provided but not a string", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { context: 123 },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "context must be a string if provided" });
  });

  it("400s when mode is not 'iterate' or 'fresh'", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { mode: "bogus" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "mode must be one of: iterate, fresh" });
  });

  it("passes an explicit 'fresh' mode and a string context through", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.rejectPlan.mockResolvedValue(makeRun({ state: RunState.Planning }));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { context: "please redo step 2", mode: "fresh" },
    });

    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.rejectPlan).toHaveBeenCalledWith(
      "run-1",
      "please redo step 2",
      "api",
      "fresh",
    );
  });

  it("treats an empty-string context as undefined", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.rejectPlan.mockResolvedValue(makeRun({ state: RunState.Planning }));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { context: "" },
    });

    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "api", "iterate");
  });

  it("returns 400 with the error message when rejectPlan throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.rejectPlan.mockRejectedValue(new Error("cannot reject in this state"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/reject-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "cannot reject in this state" });
  });
});

describe("POST /api/runs/:id/actions/re-review-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("kicks off a manual re-review in the background and returns immediately", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/re-review-plan",
      payload: { note: "re-check it" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, runId: "run-1" });
    expect(mockOrchestrator.runManualReReview).toHaveBeenCalledWith("run-1", { note: "re-check it" });
  });

  it("logs when the background re-review rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    let reject!: (err: Error) => void;
    mockOrchestrator.runManualReReview.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });
    reject(new Error("boom"));
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "boom" }),
      "Manual re-review failed",
    );
  });
});

describe("POST /api/runs/:id/actions/revise-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("kicks off a manual plan revision in the background", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/revise-plan",
      payload: { note: "tweak it" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, runId: "run-1" });
    expect(mockOrchestrator.runManualPlanRevision).toHaveBeenCalledWith("run-1", { note: "tweak it" });
  });

  it("logs when the background revision rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    let reject!: (err: Error) => void;
    mockOrchestrator.runManualPlanRevision.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });
    reject(new Error("revision boom"));
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "revision boom" }),
      "Manual plan revision failed",
    );
  });
});

describe("POST /api/runs/:id/actions/approve-review", () => {
  beforeEach(() => vi.clearAllMocks());

  it("approves the human review and returns the new state", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockResolvedValue(makeRun({ state: RunState.Done }));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, state: RunState.Done });
  });

  it("returns 400 when approveHumanReview throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockRejectedValue(new Error("not ready"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "not ready" });
  });
});

describe("POST /api/runs/:id/actions/pause", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "POST", url: "/api/runs/missing/actions/pause" });

    expect(res.statusCode).toBe(404);
  });

  it("sends a pause-ai command for the run's Linear issue", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockResolvedValue(undefined);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith("LIN-1", { type: "pause-ai" });
  });

  it("returns 400 when handleCommand throws", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockRejectedValue(new Error("cannot pause"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "cannot pause" });
  });
});

describe("POST /api/runs/:id/actions/resume", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "POST", url: "/api/runs/missing/actions/resume" });

    expect(res.statusCode).toBe(404);
  });

  it("sends a resume-ai command for the run's Linear issue", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockResolvedValue(undefined);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith("LIN-1", { type: "resume-ai" });
  });

  it("returns 400 when handleCommand throws", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockRejectedValue(new Error("cannot resume"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(res.statusCode).toBe(400);
  });
});

describe("POST /api/runs/:id/actions/retry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "POST", url: "/api/runs/missing/actions/retry" });

    expect(res.statusCode).toBe(404);
  });

  it("400s for a state that is not retryable", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun({ state: RunState.Done }));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('Retry is not supported for state "Done"');
  });

  const cases: [RunState, string][] = [
    [RunState.Todo, "retryRun"],
    [RunState.Planning, "runPlanning"],
    [RunState.PlanRevision, "runPlanRevision"],
    [RunState.PlanReview, "runPlanReview"],
    [RunState.Implementing, "runExecution"],
    [RunState.AIReview, "runReview"],
    [RunState.AddressingReview, "runRemediation"],
  ];

  for (const [state, method] of cases) {
    it(`triggers orchestrator.${method} for state ${state} and returns immediately`, async () => {
      const { app, mockRunRepo, mockOrchestrator } = await buildApp();
      mockRunRepo.findById.mockResolvedValue(makeRun({ state }));
      (mockOrchestrator as Record<string, ReturnType<typeof vi.fn>>)[method].mockResolvedValue(
        undefined,
      );

      const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true, runId: "run-1", state, retrying: true });
      expect((mockOrchestrator as Record<string, ReturnType<typeof vi.fn>>)[method]).toHaveBeenCalledWith(
        "run-1",
      );
    });
  }

  it("logs (but does not fail the request) when the triggered background retry rejects", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun({ state: RunState.Todo }));
    let reject!: (err: Error) => void;
    mockOrchestrator.retryRun.mockReturnValue(
      new Promise((_r, rj) => {
        reject = rj;
      }),
    );
    const errSpy = vi.spyOn(app.log, "error");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });
    expect(res.statusCode).toBe(200);

    reject(new Error("retry boom"));
    await new Promise((r) => setImmediate(r));

    expect(errSpy).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "retry boom" }),
      "Retry stage failed",
    );
  });
});

describe("GET /api/runs/:id/summary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("404s when the run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/summary" });

    expect(res.statusCode).toBe(404);
  });

  it("returns nulls for plan/planReview/review/executionReport when no artifacts exist", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.plan).toBeNull();
    expect(body.planReview).toBeNull();
    expect(body.review).toBeNull();
    expect(body.executionReport).toBeNull();
    expect(body.run.id).toBe("run-1");
    expect(body.run.linearIssue.identifier).toBe("ENG-42");
  });

  it("normalizes risks that are plain strings, objects with a description, and other shapes", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve({
          version: 2,
          payloadJson: {
            summary: "Do the thing",
            confidence: 0.8,
            openQuestions: [],
            steps: [{ id: "s1", title: "Step 1", description: "desc" }],
            risks: ["plain string risk", { description: "object risk" }, 42],
            testPlan: "run tests",
          },
        });
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.plan.risks).toEqual(["plain string risk", "object risk", "42"]);
    expect(body.plan.riskCount).toBe(3);
    expect(body.plan.stepCount).toBe(1);
  });

  it("includes planReview, review and executionReport payloads when present", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "PlanReview") {
        return Promise.resolve({ version: 1, payloadJson: { overallVerdict: "approved" } });
      }
      if (type === "Review") {
        return Promise.resolve({ version: 1, payloadJson: { overallVerdict: "changes_requested" } });
      }
      if (type === "ExecutionReport") {
        return Promise.resolve({
          version: 2,
          payloadJson: { executionVersion: 2, score: 0.75, scoreRationale: "solid" },
        });
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = res.json();
    expect(body.planReview).toEqual({ version: 1, payload: { overallVerdict: "approved" } });
    expect(body.review).toEqual({ version: 1, payload: { overallVerdict: "changes_requested" } });
    expect(body.executionReport).toMatchObject({
      version: 2,
      executionVersion: 2,
      score: 0.75,
      scoreRationale: "solid",
    });
  });

  it("falls back to the artifact version for executionVersion when the payload omits it", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") {
        return Promise.resolve({ version: 5, payloadJson: null });
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.json().executionReport).toMatchObject({ version: 5, executionVersion: 5 });
  });
});

describe("POST /api/runs/:id/actions/answer-questions", () => {
  beforeEach(() => vi.clearAllMocks());

  it("400s when answers is missing or empty", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [] },
    });

    expect(res.statusCode).toBe(400);
  });

  it("400s when an answer item is missing questionId or answer", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1" }] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("non-empty questionId");
  });

  it("200s and returns the updated run on success", async () => {
    const { app, mockOrchestrator } = await buildApp();
    const updatedRun = makeRun({ state: RunState.Planning });
    mockOrchestrator.answerQuestions.mockResolvedValue(updatedRun);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
    expect(mockOrchestrator.answerQuestions).toHaveBeenCalledWith("run-1", [
      { questionId: "q1", answer: "yes" },
    ]);
  });

  it("maps a PolicyError to 409", async () => {
    const { app, mockOrchestrator } = await buildApp();
    const { PolicyError } = await import("../../src/utils/errors.js");
    mockOrchestrator.answerQuestions.mockRejectedValue(new PolicyError("not allowed"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "not allowed" });
  });

  it("maps a ValidationError to 400", async () => {
    const { app, mockOrchestrator } = await buildApp();
    const { ValidationError } = await import("../../src/utils/errors.js");
    mockOrchestrator.answerQuestions.mockRejectedValue(new ValidationError("bad input"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "bad input" });
  });

  it("maps a generic error to 400", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.answerQuestions.mockRejectedValue(new Error("something else"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "something else" });
  });
});

describe("POST /api/runs/:id/actions/request-human", () => {
  beforeEach(() => vi.clearAllMocks());

  it("400s for an invalid reason", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "bogus", summary: "x" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("reason must be one of");
  });

  it("400s when summary is missing or blank", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "   " },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain("summary");
  });

  it("404s when the run does not exist", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/missing/actions/request-human",
      payload: { reason: "other", summary: "help" },
    });

    expect(res.statusCode).toBe(404);
  });

  it("debounces a repeated request with the same reason within the window", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp({ debounceHours: 6 });
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([
      {
        eventType: "HUMAN_REQUESTED",
        createdAt: new Date(),
        payloadJson: { reason: "other" },
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "help again" },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.debounced).toBe(true);
    expect(body.notified).toEqual({ slack: false, email: false });
  });

  it("does not debounce when the prior event is for a different reason", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp({ debounceHours: 6 });
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([
      {
        eventType: "HUMAN_REQUESTED",
        createdAt: new Date(),
        payloadJson: { reason: "plan_ambiguous" },
      },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "help" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().debounced).toBe(false);
  });

  it("records the event without a notification channel when none is configured", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "impl_uncertain", summary: "not sure" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ok: true,
      debounced: false,
      notified: { slack: false, email: false },
    });
    expect(mockEventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        eventType: "HUMAN_REQUESTED",
        source: "api",
      }),
    );
  });

  it("sends through the notification service and reports per-channel results", async () => {
    const mockNotificationService = {
      isConfigured: vi.fn().mockReturnValue(true),
      sendHumanRequest: vi.fn().mockResolvedValue({
        slack: { attempted: true, ok: true },
        email: { attempted: true, ok: false, error: "smtp down" },
      }),
    };
    const { app, mockRunRepo } = await buildApp({ notificationService: mockNotificationService });
    mockRunRepo.findById.mockResolvedValue(makeRun());

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "plan_low_confidence", summary: "low confidence plan", context: "ctx" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().notified).toEqual({ slack: true, email: false });
    expect(mockNotificationService.sendHumanRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        reason: "plan_low_confidence",
        summary: "low confidence plan",
        context: "ctx",
      }),
    );
  });

  it("includes plan confidence and open questions from the latest Plan artifact", async () => {
    const mockNotificationService = {
      isConfigured: vi.fn().mockReturnValue(true),
      sendHumanRequest: vi.fn().mockResolvedValue({
        slack: { attempted: false, ok: false },
        email: { attempted: false, ok: false },
      }),
    };
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp({
      notificationService: mockNotificationService,
    });
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockResolvedValue({
      payloadJson: { confidence: 0.4, openQuestions: [{ id: "q1", question: "?", requiredForExecution: true }] },
    });

    await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "plan_ambiguous", summary: "ambiguous plan" },
    });

    expect(mockNotificationService.sendHumanRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        planConfidence: 0.4,
        openQuestions: [{ id: "q1", question: "?", requiredForExecution: true }],
      }),
    );
  });
});
