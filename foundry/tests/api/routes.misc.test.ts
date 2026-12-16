import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify from "fastify";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "Add feature",
    linearIssueUrl: "https://linear.app/team/issue/LIN-1",
    repo: "test-repo",
    branchName: "main",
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

interface BuildAppOptions {
  orchestratorOverrides?: Record<string, unknown>;
  linearPollService?: Record<string, unknown> | undefined;
  routeOptions?: Record<string, unknown>;
}

async function buildApp(opts: BuildAppOptions = {}) {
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
    runPlanRevision: vi.fn(),
    runPlanReview: vi.fn(),
    runExecution: vi.fn(),
    runReview: vi.fn(),
    runRemediation: vi.fn(),
    runManualReReview: vi.fn(),
    runManualPlanRevision: vi.fn(),
    retryRun: vi.fn(),
    runPlanning: vi.fn(),
    ...opts.orchestratorOverrides,
  };

  const mockEmitter = {
    on: vi.fn(),
    off: vi.fn(),
    emitChatReply: vi.fn(),
  };

  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
    opts.linearPollService as never,
    opts.routeOptions as never,
  );

  await app.ready();
  return { app, mockRunRepo, mockArtifactRepo, mockEventRepo, mockOrchestrator, mockEmitter, mockProcessRunner };
}

describe("GET /api/runs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns { runs } from findAll with no state filter", async () => {
    const { app, mockRunRepo } = await buildApp();
    const runs = [makeRun()];
    mockRunRepo.findAll.mockResolvedValue(runs);

    const res = await app.inject({ method: "GET", url: "/api/runs" });

    expect(res.statusCode).toBe(200);
    expect(mockRunRepo.findAll).toHaveBeenCalledWith(undefined);
    expect(res.json()).toEqual(JSON.parse(JSON.stringify({ runs })));
  });

  it("passes the state querystring through to findAll", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findAll.mockResolvedValue([]);

    await app.inject({ method: "GET", url: "/api/runs?state=Done" });

    expect(mockRunRepo.findAll).toHaveBeenCalledWith("Done");
  });
});

describe("GET /api/runs/:id", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing" });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Run not found" });
  });

  it("returns run with artifacts and events when found", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockArtifactRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockArtifactRepo.findByRunId.mockResolvedValue([{ id: "art-1" }]);
    mockEventRepo.findByRunId.mockResolvedValue([{ id: "evt-1" }]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { run: unknown; artifacts: unknown[]; events: unknown[] };
    expect(body.run).toMatchObject({ id: "run-1" });
    expect(body.artifacts).toEqual([{ id: "art-1" }]);
    expect(body.events).toEqual([{ id: "evt-1" }]);
  });
});

describe("GET /api/runs/:id/artifacts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/artifacts" });

    expect(res.statusCode).toBe(404);
  });

  it("returns artifacts for an existing run", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findByRunId.mockResolvedValue([{ id: "a1" }]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/artifacts" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ artifacts: [{ id: "a1" }] });
  });
});

describe("GET /api/runs/:id/events", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/events" });

    expect(res.statusCode).toBe(404);
  });

  it("returns events for an existing run", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([{ id: "e1" }]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/events" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ events: [{ id: "e1" }] });
  });
});

describe("POST /api/runs/:id/actions/approve-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("approves the plan, fires runExecution in the background, and returns the new state", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(run);
    mockOrchestrator.runExecution.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
      payload: { note: "looks good" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, state: RunState.Implementing });
    expect(mockOrchestrator.approvePlan).toHaveBeenCalledWith("run-1", { note: "looks good" });
    expect(mockOrchestrator.runExecution).toHaveBeenCalledWith("run-1", { note: "looks good" });
  });

  it("logs but does not reject the request when the background runExecution rejects", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(run);
    mockOrchestrator.runExecution.mockRejectedValue(new Error("boom"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
    });

    expect(res.statusCode).toBe(200);
    // allow the fire-and-forget rejection handler (.catch) to run
    await new Promise((r) => setTimeout(r, 10));
  });

  it("treats a whitespace-only note as absent (sanitizeNote trims to empty)", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(run);
    mockOrchestrator.runExecution.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
      payload: { note: "   " },
    });

    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.approvePlan).toHaveBeenCalledWith("run-1", { note: undefined });
  });

  it("returns 400 when approvePlan throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockRejectedValue(new Error("Wrong state"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Wrong state" });
  });
});

describe("POST /api/runs/:id/actions/reject-plan — mode validation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 400 when mode is not one of the valid modes", async () => {
    const { app } = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { mode: "bogus" },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "mode must be one of: iterate, fresh" });
  });

  it("passes mode=fresh through to orchestrator.rejectPlan", async () => {
    const run = makeRun();
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.rejectPlan.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { mode: "fresh", context: "start over" },
    });

    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.rejectPlan).toHaveBeenCalledWith("run-1", "start over", "api", "fresh");
  });
});

describe("POST /api/runs/:id/actions/re-review-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fires runManualReReview in the background and returns ok", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/re-review-plan",
      payload: { note: "please re-check" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, runId: "run-1" });
    expect(mockOrchestrator.runManualReReview).toHaveBeenCalledWith("run-1", {
      note: "please re-check",
    });
  });

  it("logs but does not reject when the background call fails", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockRejectedValue(new Error("fail"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/re-review-plan",
    });

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("returns 400 when sanitizeNote/synchronous orchestrator call throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // runManualReReview throws synchronously (not via rejected promise)
    mockOrchestrator.runManualReReview.mockImplementation(() => {
      throw new Error("synchronous failure");
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/re-review-plan",
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "synchronous failure" });
  });
});

describe("POST /api/runs/:id/actions/revise-plan", () => {
  beforeEach(() => vi.clearAllMocks());

  it("fires runManualPlanRevision in the background and returns ok", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockResolvedValue(undefined);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/revise-plan",
      payload: { note: "adjust plan" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, runId: "run-1" });
    expect(mockOrchestrator.runManualPlanRevision).toHaveBeenCalledWith("run-1", {
      note: "adjust plan",
    });
  });

  it("logs but does not reject when the background call fails", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockRejectedValue(new Error("fail"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/revise-plan",
    });

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("returns 400 when the orchestrator call throws synchronously", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockImplementation(() => {
      throw new Error("synchronous failure");
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/revise-plan",
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "synchronous failure" });
  });
});

describe("POST /api/runs/:id/actions/approve-review", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the new state on success", async () => {
    const run = makeRun({ state: RunState.Done });
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-review",
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, state: RunState.Done });
    expect(mockOrchestrator.approveHumanReview).toHaveBeenCalledWith("run-1");
  });

  it("returns 400 when approveHumanReview throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockRejectedValue(new Error("Wrong state"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-review",
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Wrong state" });
  });
});

describe("POST /api/runs/:id/actions/pause", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "POST", url: "/api/runs/missing/actions/pause" });

    expect(res.statusCode).toBe(404);
  });

  it("calls handleCommand with pause-ai and returns ok", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockOrchestrator.handleCommand.mockResolvedValue(undefined);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith(run.linearIssueId, {
      type: "pause-ai",
    });
  });

  it("returns 400 when handleCommand throws", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockOrchestrator.handleCommand.mockRejectedValue(new Error("cannot pause"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "cannot pause" });
  });
});

describe("POST /api/runs/:id/actions/resume", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "POST", url: "/api/runs/missing/actions/resume" });

    expect(res.statusCode).toBe(404);
  });

  it("calls handleCommand with resume-ai and returns ok", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockOrchestrator.handleCommand.mockResolvedValue(undefined);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith(run.linearIssueId, {
      type: "resume-ai",
    });
  });

  it("returns 400 when handleCommand throws", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockOrchestrator.handleCommand.mockRejectedValue(new Error("cannot resume"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "cannot resume" });
  });
});

describe("POST /api/runs/:id/actions/retry", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "POST", url: "/api/runs/missing/actions/retry" });

    expect(res.statusCode).toBe(404);
  });

  it("returns 400 for a non-retryable state", async () => {
    const run = makeRun({ state: RunState.Done });
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: string };
    expect(body.error).toContain('Retry is not supported for state "Done"');
    expect(body.error).toContain("Retryable states:");
  });

  it.each([
    [RunState.Todo, "retryRun"],
    [RunState.Planning, "runPlanning"],
    [RunState.PlanRevision, "runPlanRevision"],
    [RunState.PlanReview, "runPlanReview"],
    [RunState.Implementing, "runExecution"],
    [RunState.AIReview, "runReview"],
    [RunState.AddressingReview, "runRemediation"],
  ] as const)("retries from state %s by invoking orchestrator.%s", async (state, method) => {
    const run = makeRun({ state });
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    (mockOrchestrator[method] as ReturnType<typeof vi.fn>).mockResolvedValue(undefined);

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, runId: "run-1", state, retrying: true });
    expect(mockOrchestrator[method]).toHaveBeenCalledWith("run-1");
  });

  it("logs but does not reject the request when the triggered retry rejects", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockOrchestrator.retryRun.mockRejectedValue(new Error("retry failed"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });
});

describe("GET /api/runs/:id/summary", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/summary" });

    expect(res.statusCode).toBe(404);
  });

  it("returns null plan/planReview/review/executionReport when no artifacts exist", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockArtifactRepo.findLatestByType.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      plan: unknown;
      planReview: unknown;
      review: unknown;
      executionReport: unknown;
      run: { id: string };
    };
    expect(body.run.id).toBe("run-1");
    expect(body.plan).toBeNull();
    expect(body.planReview).toBeNull();
    expect(body.review).toBeNull();
    expect(body.executionReport).toBeNull();
  });

  it("builds plan summary including risks as strings/objects and steps", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    mockArtifactRepo.findLatestByType.mockImplementation(
      async (_runId: string, type: string) => {
        if (type === "Plan") {
          return {
            version: 3,
            payloadJson: {
              summary: "Do the thing",
              confidence: 0.9,
              openQuestions: [{ id: "q1", question: "why?", requiredForExecution: true }],
              steps: [{ id: "s1", title: "Step 1", description: "do step 1", extra: "ignored" }],
              risks: ["plain risk", { description: "object risk" }, { weird: "no-description" }, 42],
              testPlan: "run tests",
            },
          };
        }
        if (type === "PlanReview") {
          return { version: 1, payloadJson: { approved: true } };
        }
        if (type === "Review") {
          return { version: 2, payloadJson: { approved: false } };
        }
        if (type === "ExecutionReport") {
          return {
            version: 4,
            payloadJson: { executionVersion: 4, score: 0.8, scoreRationale: "good" },
          };
        }
        return null;
      },
    );

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      plan: {
        summary: string;
        confidence: number;
        stepCount: number;
        steps: { id: string; title: string; description: string }[];
        risks: string[];
        riskCount: number;
      };
      planReview: { version: number; payload: unknown };
      review: { version: number; payload: unknown };
      executionReport: {
        version: number;
        executionVersion: number;
        score: number;
        scoreRationale: string;
      };
    };

    expect(body.plan.summary).toBe("Do the thing");
    expect(body.plan.stepCount).toBe(1);
    expect(body.plan.steps).toEqual([{ id: "s1", title: "Step 1", description: "do step 1" }]);
    expect(body.plan.risks).toEqual(["plain risk", "object risk", '{"weird":"no-description"}', "42"]);
    expect(body.plan.riskCount).toBe(4);
    expect(body.planReview).toEqual({ version: 1, payload: { approved: true } });
    expect(body.review).toEqual({ version: 2, payload: { approved: false } });
    expect(body.executionReport).toMatchObject({
      version: 4,
      executionVersion: 4,
      score: 0.8,
      scoreRationale: "good",
    });
  });

  it("stringifies a risk object whose JSON.stringify throws via String(r) fallback", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    const circular: Record<string, unknown> = { weird: "no-description" };
    circular.self = circular; // JSON.stringify throws on circular structures

    mockArtifactRepo.findLatestByType.mockImplementation(
      async (_runId: string, type: string) => {
        if (type === "Plan") {
          return { version: 1, payloadJson: { risks: [circular] } };
        }
        return null;
      },
    );

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { plan: { risks: string[] } };
    expect(body.plan.risks).toEqual(["[object Object]"]);
  });

  it("returns an empty steps array and zero stepCount when plan.steps is not an array", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    mockArtifactRepo.findLatestByType.mockImplementation(
      async (_runId: string, type: string) => {
        if (type === "Plan") {
          return { version: 1, payloadJson: { summary: "no steps field" } };
        }
        return null;
      },
    );

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { plan: { steps: unknown[]; stepCount: number } };
    expect(body.plan.steps).toEqual([]);
    expect(body.plan.stepCount).toBe(0);
  });

  it("falls back executionVersion to artifact version when payload omits it", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    mockArtifactRepo.findLatestByType.mockImplementation(
      async (_runId: string, type: string) => {
        if (type === "ExecutionReport") {
          return { version: 7, payloadJson: {} };
        }
        return null;
      },
    );

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = res.json() as { executionReport: { version: number; executionVersion: number } };
    expect(body.executionReport.version).toBe(7);
    expect(body.executionReport.executionVersion).toBe(7);
  });
});

describe("POST /api/runs/:id/chat — workingDirectory fallback", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 422 when workingDirectory is missing and has no /.worktrees/ segment to fall back from", async () => {
    const run = makeRun({ workingDirectory: "/definitely/does/not/exist/anywhere" });
    const mockClaudeCodeRunner = { chatRun: vi.fn() };
    const { app, mockRunRepo } = await buildApp({
      routeOptions: { claudeCodeRunner: mockClaudeCodeRunner },
    });
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({
      error: "Working directory not found — the repository may have been removed",
    });
    expect(mockClaudeCodeRunner.chatRun).not.toHaveBeenCalled();
  });

  it("falls back to the main repo directory when the worktree under /.worktrees/ is gone", async () => {
    const baseDir = mkdtempSync(join(tmpdir(), "routes-misc-worktree-fallback-"));
    const run = makeRun({ workingDirectory: join(baseDir, ".worktrees", "run-1") });
    const mockClaudeCodeRunner = {
      chatRun: vi.fn().mockResolvedValue({ text: "ok", durationMs: 10 }),
    };
    const { app, mockRunRepo } = await buildApp({
      routeOptions: { claudeCodeRunner: mockClaudeCodeRunner },
    });
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(200);
    expect(mockClaudeCodeRunner.chatRun).toHaveBeenCalledOnce();
    const [input] = mockClaudeCodeRunner.chatRun.mock.calls[0] as [{ workingDirectory: string }];
    expect(input.workingDirectory).toBe(baseDir);
  });
});

describe("POST /api/runs/:id/actions/request-human — 404", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/missing/actions/request-human",
      payload: { reason: "other", summary: "hello" },
    });

    expect(res.statusCode).toBe(404);
  });

  it("treats a blank/whitespace context as absent", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockEventRepo } = await buildApp({
      orchestratorOverrides: {},
    });
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "hello", context: "   " },
    });

    expect(res.statusCode).toBe(200);
    expect(mockEventRepo.create).toHaveBeenCalledTimes(1);
    const payload = mockEventRepo.create.mock.calls[0]![0] as { payloadJson: { context: unknown } };
    expect(payload.payloadJson.context).toBeNull();
  });
});

describe("GET /api/runs/:id/skills — edge branches", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 400 when the :id param resolves to an empty string", async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: "GET", url: "/api/runs//skills" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "runId is required" });
  });

  it("defaults skillIds to [] when a SKILL_INJECTION event's payload omits it", async () => {
    const mockAgentSkillRepo = {
      findById: vi.fn(),
      findByRepoCategoryNearTime: vi.fn().mockResolvedValue(null),
    };
    const { app, mockRunRepo, mockEventRepo, mockOrchestrator } = await buildApp({
      orchestratorOverrides: { getAgentSkillRepo: vi.fn().mockReturnValue(mockAgentSkillRepo) },
    });
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "x", payloadJson: {}, createdAt: new Date() },
    ]);
    void mockOrchestrator;

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as { injectedSkills: unknown[] };
    expect(body.injectedSkills).toEqual([]);
    expect(mockAgentSkillRepo.findById).not.toHaveBeenCalled();
  });

  it("defaults shouldPersist to false and reason to '' when the SKILL_DISTILLATION payload omits them", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_DISTILLATION",
        source: "x",
        payloadJson: {},
        createdAt: new Date(),
      },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });

    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      distillationDecision: { shouldPersist: boolean; reason: string } | null;
    };
    expect(body.distillationDecision).toMatchObject({ shouldPersist: false, reason: "" });
  });
});

describe("POST /api/runs/:id/chat — non-Error rejection from chatRun", () => {
  it("falls back to String(err) when chatRun rejects with a non-Error value", async () => {
    const run = makeRun();
    const mockClaudeCodeRunner = {
      // eslint-disable-next-line prefer-promise-reject-errors
      chatRun: vi.fn().mockRejectedValue("a plain string failure"),
    };
    const { app, mockRunRepo } = await buildApp({
      routeOptions: { claudeCodeRunner: mockClaudeCodeRunner },
    });
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "hi" },
    });

    expect(res.statusCode).toBe(500);
  });
});

describe("Routes — non-Error rejection fallbacks (String(err) branch)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("approve-plan: returns 400 with String(err) when approvePlan rejects a non-Error", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.approvePlan.mockRejectedValue("plain approve-plan failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain approve-plan failure" });
  });

  it("approve-plan: logs String(err) when the background runExecution rejects a non-Error", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(run);
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.runExecution.mockRejectedValue("plain background failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });
    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("reject-plan: returns 400 with String(err) when rejectPlan rejects a non-Error", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.rejectPlan.mockRejectedValue("plain reject-plan failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/reject-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain reject-plan failure" });
  });

  it("re-review-plan: returns 400 with String(err) when the orchestrator call throws a non-Error synchronously", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "plain sync failure";
    });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain sync failure" });
  });

  it("re-review-plan: logs String(err) when the background call rejects a non-Error", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.runManualReReview.mockRejectedValue("plain background failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });
    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("revise-plan: returns 400 with String(err) when the orchestrator call throws a non-Error synchronously", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "plain sync failure";
    });

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain sync failure" });
  });

  it("revise-plan: logs String(err) when the background call rejects a non-Error", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.runManualPlanRevision.mockRejectedValue("plain background failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });
    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("approve-review: returns 400 with String(err) when approveHumanReview rejects a non-Error", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.approveHumanReview.mockRejectedValue("plain approve-review failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain approve-review failure" });
  });

  it("pause: returns 400 with String(err) when handleCommand rejects a non-Error", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.handleCommand.mockRejectedValue("plain pause failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain pause failure" });
  });

  it("resume: returns 400 with String(err) when handleCommand rejects a non-Error", async () => {
    const run = makeRun();
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.handleCommand.mockRejectedValue("plain resume failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain resume failure" });
  });

  it("answer-questions: falls back to String(err) for an error that is neither PolicyError nor ValidationError", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.answerQuestions.mockRejectedValue("plain answer-questions failure");

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "plain answer-questions failure" });
  });

  it("answer-questions: uses err.message for a generic Error that is neither PolicyError nor ValidationError", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.answerQuestions.mockRejectedValue(new Error("generic orchestrator failure"));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "generic orchestrator failure" });
  });

  it("retry: logs String(err) when the triggered retry rejects a non-Error", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.retryRun.mockRejectedValue("plain retry failure");

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });
    expect(res.statusCode).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
  });

  it("linear/pending: returns 500 with String(err) when discoverPendingIssues rejects a non-Error", async () => {
    const mockLinearPoll = {
      // eslint-disable-next-line prefer-promise-reject-errors
      discoverPendingIssues: vi.fn().mockRejectedValue("plain linear pending failure"),
      startRunsForIssues: vi.fn(),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "plain linear pending failure" });
  });

  it("linear/ingest: returns 500 with String(err) when startRunsForIssues rejects a non-Error", async () => {
    const mockLinearPoll = {
      discoverPendingIssues: vi.fn(),
      // eslint-disable-next-line prefer-promise-reject-errors
      startRunsForIssues: vi.fn().mockRejectedValue("plain linear ingest failure"),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "plain linear ingest failure" });
  });
});

describe("POST /api/runs/:id/actions/request-human — debounce predicate branches", () => {
  beforeEach(() => vi.clearAllMocks());

  it("skips non-HUMAN_REQUESTED events and HUMAN_REQUESTED events older than the debounce window", async () => {
    const tooOld = new Date(Date.now() - 100 * 60 * 60 * 1000); // 100h ago, well past the 6h default
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([
      { eventType: "PLAN_CREATED", createdAt: new Date(), payloadJson: {} },
      { eventType: "HUMAN_REQUESTED", createdAt: tooOld, payloadJson: { reason: "other" } },
    ]);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "fresh request" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ debounced: false });
  });

  it("omits linearIssue.identifier (via ?? undefined) when the run has no linearIssueIdentifier", async () => {
    const run = makeRun({ linearIssueIdentifier: null });
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/request-human",
      payload: { reason: "other", summary: "no identifier on this run" },
    });

    expect(res.statusCode).toBe(200);
  });
});

describe("GET /api/processes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns all active processes when no runId filter is given", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/processes" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      processes: [
        { id: "p1", runId: "run-1" },
        { id: "p2", runId: "run-2" },
      ],
    });
  });

  it("filters active processes by runId querystring", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/processes?runId=run-2" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ processes: [{ id: "p2", runId: "run-2" }] });
  });
});

describe("GET /api/processes/:id/output", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when there is no output for the process", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue(null);

    const res = await app.inject({ method: "GET", url: "/api/processes/missing/output" });

    expect(res.statusCode).toBe(404);
  });

  it("returns the process output when present", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue("some log output");

    const res = await app.inject({ method: "GET", url: "/api/processes/p1/output" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ processId: "p1", output: "some log output" });
  });
});

describe("GET /api/linear/pending", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 501 when no linearPollService is configured", async () => {
    const { app } = await buildApp({ linearPollService: undefined });

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(501);
  });

  it("returns issues from discoverPendingIssues on success", async () => {
    const mockLinearPoll = {
      discoverPendingIssues: vi.fn().mockResolvedValue([{ id: "LIN-5" }]),
      startRunsForIssues: vi.fn(),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ issues: [{ id: "LIN-5" }] });
  });

  it("returns 500 when discoverPendingIssues throws", async () => {
    const mockLinearPoll = {
      discoverPendingIssues: vi.fn().mockRejectedValue(new Error("linear API down")),
      startRunsForIssues: vi.fn(),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "linear API down" });
  });
});

describe("POST /api/linear/ingest", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 501 when no linearPollService is configured", async () => {
    const { app } = await buildApp({ linearPollService: undefined });

    const res = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });

    expect(res.statusCode).toBe(501);
  });

  it("returns 400 when issueIds is missing or empty", async () => {
    const mockLinearPoll = {
      discoverPendingIssues: vi.fn(),
      startRunsForIssues: vi.fn(),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: [] },
    });

    expect(res.statusCode).toBe(400);
  });

  it("returns ok + result on success", async () => {
    const mockLinearPoll = {
      discoverPendingIssues: vi.fn(),
      startRunsForIssues: vi.fn().mockResolvedValue({ started: 1, skipped: 0 }),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, started: 1, skipped: 0 });
    expect(mockLinearPoll.startRunsForIssues).toHaveBeenCalledWith(["LIN-1"]);
  });

  it("returns 500 when startRunsForIssues throws", async () => {
    const mockLinearPoll = {
      discoverPendingIssues: vi.fn(),
      startRunsForIssues: vi.fn().mockRejectedValue(new Error("db error")),
    };
    const { app } = await buildApp({ linearPollService: mockLinearPoll });

    const res = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "db error" });
  });
});

describe("GET /api/events/stream", () => {
  // This route opens a long-lived SSE connection and never ends the response,
  // so `app.inject()` would hang waiting for the response to finish. Instead,
  // capture the raw route handler via a spy on `app.get` and invoke it with
  // hand-built request/reply doubles that mimic Fastify's `.raw` API.
  async function buildStreamHandler() {
    const app = Fastify({ logger: false });
    const originalGet = app.get.bind(app);
    let streamHandler:
      | ((request: unknown, reply: unknown) => void)
      | undefined;

    vi.spyOn(app, "get").mockImplementation((path: unknown, ...rest: unknown[]) => {
      if (path === "/api/events/stream") {
        streamHandler = rest[rest.length - 1] as (request: unknown, reply: unknown) => void;
      }
      return originalGet(path as never, ...(rest as never[]));
    });

    const built = await buildApp();
    // registerApiRoutes already ran inside buildApp() against a *different*
    // app instance, so register again against our spied app to capture the
    // handler, reusing the same mocked collaborators.
    const { registerApiRoutes: register } = await import("../../src/api/routes.js");
    register(
      app,
      built.mockOrchestrator as never,
      built.mockEmitter as never,
      built.mockProcessRunner as never,
    );

    if (!streamHandler) throw new Error("stream handler was not captured");
    return { streamHandler, mockEmitter: built.mockEmitter };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sets SSE headers, registers a dashboard listener, and writes events as they occur", async () => {
    const { streamHandler, mockEmitter } = await buildStreamHandler();

    const writes: string[] = [];
    const closeHandlers: Array<() => void> = [];
    const fakeReply = {
      raw: {
        writeHead: vi.fn(),
        write: vi.fn((chunk: string) => {
          writes.push(chunk);
        }),
      },
    };
    const fakeRequest = {
      raw: {
        on: vi.fn((event: string, cb: () => void) => {
          if (event === "close") closeHandlers.push(cb);
        }),
      },
    };

    streamHandler(fakeRequest, fakeReply);

    expect(fakeReply.raw.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(writes[0]).toBe(":\n\n");
    expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));

    const dashboardHandler = mockEmitter.on.mock.calls.find((c) => c[0] === "dashboard")![1] as (
      event: unknown,
    ) => void;
    dashboardHandler({ type: "run:created", runId: "run-1" });

    const eventWrite = writes.find((w) => w.includes("run:created"));
    expect(eventWrite).toBeDefined();
    expect(eventWrite).toContain('"runId":"run-1"');

    // Simulate the client disconnecting: the handler should unregister itself.
    expect(closeHandlers).toHaveLength(1);
    closeHandlers[0]!();
    expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", dashboardHandler);
  });

  it("writes a heartbeat comment on the 15s interval until the connection closes", async () => {
    vi.useFakeTimers();
    try {
      const { streamHandler } = await buildStreamHandler();

      const writes: string[] = [];
      const closeHandlers: Array<() => void> = [];
      const fakeReply = {
        raw: {
          writeHead: vi.fn(),
          write: vi.fn((chunk: string) => {
            writes.push(chunk);
          }),
        },
      };
      const fakeRequest = {
        raw: {
          on: vi.fn((event: string, cb: () => void) => {
            if (event === "close") closeHandlers.push(cb);
          }),
        },
      };

      streamHandler(fakeRequest, fakeReply);
      const writesAfterOpen = writes.length;

      vi.advanceTimersByTime(15_000);
      expect(writes.length).toBeGreaterThan(writesAfterOpen);

      const countBeforeClose = writes.length;
      closeHandlers[0]!();

      vi.advanceTimersByTime(60_000);
      // No further heartbeats should be written once the interval is cleared.
      expect(writes.length).toBe(countBeforeClose);
    } finally {
      vi.useRealTimers();
    }
  });
});
