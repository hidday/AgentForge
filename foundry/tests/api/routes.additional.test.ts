import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "Add login",
    linearIssueUrl: "https://linear.app/team/issue/LIN-1",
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
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

interface BuildAppOptions {
  run?: ReturnType<typeof makeRun> | null;
  artifacts?: unknown[];
  events?: unknown[];
  findLatestByType?: (runId: string, type: string) => Promise<unknown>;
  linearPollService?: Record<string, unknown> | undefined;
  orchestratorOverrides?: Record<string, unknown>;
}

function buildApp(opts: BuildAppOptions = {}) {
  const run = opts.run === undefined ? makeRun() : opts.run;

  const mockRunRepo = {
    findById: vi.fn().mockResolvedValue(run),
    findAll: vi.fn().mockResolvedValue([run].filter(Boolean)),
  };
  const mockArtifactRepo = {
    findByRunId: vi.fn().mockResolvedValue(opts.artifacts ?? []),
    findLatestByType: vi.fn().mockImplementation(opts.findLatestByType ?? (() => Promise.resolve(null))),
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
  };
  const mockEventRepo = {
    findByRunId: vi.fn().mockResolvedValue(opts.events ?? []),
    create: vi.fn().mockResolvedValue({}),
  };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    getAgentSkillRepo: () => undefined,
    approvePlan: vi.fn().mockResolvedValue(run),
    rejectPlan: vi.fn().mockResolvedValue(run),
    runExecution: vi.fn().mockResolvedValue(run),
    runManualReReview: vi.fn().mockResolvedValue(run),
    runManualPlanRevision: vi.fn().mockResolvedValue(run),
    approveHumanReview: vi.fn().mockResolvedValue(run),
    handleCommand: vi.fn().mockResolvedValue(undefined),
    answerQuestions: vi.fn().mockResolvedValue(run),
    retryRun: vi.fn().mockResolvedValue(run),
    runPlanning: vi.fn().mockResolvedValue(run),
    runPlanRevision: vi.fn().mockResolvedValue(run),
    runPlanReview: vi.fn().mockResolvedValue(run),
    runReview: vi.fn().mockResolvedValue(run),
    runRemediation: vi.fn().mockResolvedValue(run),
    ...opts.orchestratorOverrides,
  };

  const dashboardHandlers = new Map<string, (event: unknown) => void>();
  const mockEmitter = {
    on: vi.fn((event: string, handler: (event: unknown) => void) => {
      dashboardHandlers.set(event, handler);
    }),
    off: vi.fn((event: string) => {
      dashboardHandlers.delete(event);
    }),
    emit: (event: string, payload: unknown) => dashboardHandlers.get(event)?.(payload),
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
    {},
  );

  return { app, mockRunRepo, mockArtifactRepo, mockEventRepo, mockOrchestrator, mockProcessRunner, mockEmitter };
}

describe("GET /api/runs", () => {
  it("lists runs, forwarding the state query filter", async () => {
    const { app, mockRunRepo } = buildApp();
    const response = await app.inject({ method: "GET", url: "/api/runs?state=Todo,Planning" });

    expect(response.statusCode).toBe(200);
    expect(mockRunRepo.findAll).toHaveBeenCalledWith("Todo,Planning");
    expect(JSON.parse(response.body).runs).toHaveLength(1);
  });
});

describe("GET /api/runs/:id", () => {
  it("returns 404 when the run does not exist", async () => {
    const { app } = buildApp({ run: null });
    const response = await app.inject({ method: "GET", url: "/api/runs/missing" });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual({ error: "Run not found" });
  });

  it("returns the run with its artifacts and events", async () => {
    const { app } = buildApp({ artifacts: [{ id: "a1" }], events: [{ id: "e1" }] });
    const response = await app.inject({ method: "GET", url: "/api/runs/run-1" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.run.id).toBe("run-1");
    expect(body.artifacts).toEqual([{ id: "a1" }]);
    expect(body.events).toEqual([{ id: "e1" }]);
  });
});

describe("GET /api/runs/:id/artifacts", () => {
  it("returns 404 when the run does not exist", async () => {
    const { app } = buildApp({ run: null });
    const response = await app.inject({ method: "GET", url: "/api/runs/missing/artifacts" });
    expect(response.statusCode).toBe(404);
  });

  it("returns the run's artifacts", async () => {
    const { app } = buildApp({ artifacts: [{ id: "a1" }, { id: "a2" }] });
    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/artifacts" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).artifacts).toHaveLength(2);
  });
});

describe("GET /api/runs/:id/events", () => {
  it("returns 404 when the run does not exist", async () => {
    const { app } = buildApp({ run: null });
    const response = await app.inject({ method: "GET", url: "/api/runs/missing/events" });
    expect(response.statusCode).toBe(404);
  });

  it("returns the run's events", async () => {
    const { app } = buildApp({ events: [{ id: "e1" }] });
    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/events" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).events).toEqual([{ id: "e1" }]);
  });
});

describe("POST /api/runs/:id/actions/approve-plan", () => {
  it("approves the plan and fires execution in the background", async () => {
    const { app, mockOrchestrator } = buildApp({ run: makeRun({ state: RunState.Implementing }) });
    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
      payload: { note: "go ahead" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, state: RunState.Implementing });
    expect(mockOrchestrator.approvePlan).toHaveBeenCalledWith("run-1", { note: "go ahead" });
    expect(mockOrchestrator.runExecution).toHaveBeenCalledWith("run-1", { note: "go ahead" });
  });

  it("returns 400 with the error message when approvePlan throws", async () => {
    const { app, mockOrchestrator } = buildApp();
    mockOrchestrator.approvePlan.mockRejectedValue(new Error("No plan artifact found"));

    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: "No plan artifact found" });
  });
});

describe("POST /api/runs/:id/actions/re-review-plan", () => {
  it("triggers a manual re-review in the background and returns immediately", async () => {
    const { app, mockOrchestrator } = buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/re-review-plan",
      payload: { note: "look closer" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, runId: "run-1" });
    expect(mockOrchestrator.runManualReReview).toHaveBeenCalledWith("run-1", { note: "look closer" });
  });
});

describe("POST /api/runs/:id/actions/revise-plan", () => {
  it("triggers a manual plan revision in the background", async () => {
    const { app, mockOrchestrator } = buildApp();
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });

    expect(response.statusCode).toBe(200);
    expect(mockOrchestrator.runManualPlanRevision).toHaveBeenCalledWith("run-1", { note: undefined });
  });
});

describe("POST /api/runs/:id/actions/approve-review", () => {
  it("approves human review and returns the new state", async () => {
    const { app, mockOrchestrator } = buildApp({ run: makeRun({ state: RunState.Done }) });
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, state: RunState.Done });
    expect(mockOrchestrator.approveHumanReview).toHaveBeenCalledWith("run-1");
  });

  it("returns 400 when approveHumanReview throws", async () => {
    const { app, mockOrchestrator } = buildApp();
    mockOrchestrator.approveHumanReview.mockRejectedValue(new Error("Run not found: run-1"));

    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });

    expect(response.statusCode).toBe(400);
  });
});

describe("POST /api/runs/:id/actions/pause and /resume", () => {
  it("pause dispatches a pause-ai command for the run's issue", async () => {
    const { app, mockOrchestrator } = buildApp();
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith("LIN-1", { type: "pause-ai" });
  });

  it("resume dispatches a resume-ai command for the run's issue", async () => {
    const { app, mockOrchestrator } = buildApp();
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });

    expect(response.statusCode).toBe(200);
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith("LIN-1", { type: "resume-ai" });
  });

  it("pause returns 404 when the run does not exist", async () => {
    const { app } = buildApp({ run: null });
    const response = await app.inject({ method: "POST", url: "/api/runs/missing/actions/pause" });
    expect(response.statusCode).toBe(404);
  });

  it("resume returns 400 with the error message when handleCommand throws", async () => {
    const { app, mockOrchestrator } = buildApp();
    mockOrchestrator.handleCommand.mockRejectedValue(new Error("boom"));
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: "boom" });
  });
});

describe("POST /api/runs/:id/actions/retry", () => {
  it("returns 404 when the run does not exist", async () => {
    const { app } = buildApp({ run: null });
    const response = await app.inject({ method: "POST", url: "/api/runs/missing/actions/retry" });
    expect(response.statusCode).toBe(404);
  });

  it("returns 400 for a non-retryable state", async () => {
    const { app } = buildApp({ run: makeRun({ state: RunState.Done }) });
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error).toContain("Retry is not supported for state");
  });

  it.each([
    [RunState.Todo, "retryRun"],
    [RunState.Planning, "runPlanning"],
    [RunState.PlanRevision, "runPlanRevision"],
    [RunState.PlanReview, "runPlanReview"],
    [RunState.Implementing, "runExecution"],
    [RunState.AIReview, "runReview"],
    [RunState.AddressingReview, "runRemediation"],
  ] as const)("retries state %s via orchestrator.%s", async (state, methodName) => {
    const { app, mockOrchestrator } = buildApp({ run: makeRun({ state }) });
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, runId: "run-1", state, retrying: true });
    expect((mockOrchestrator as Record<string, ReturnType<typeof vi.fn>>)[methodName]).toHaveBeenCalledWith("run-1");
  });
});

describe("GET /api/runs/:id/summary", () => {
  it("returns 404 when the run does not exist", async () => {
    const { app } = buildApp({ run: null });
    const response = await app.inject({ method: "GET", url: "/api/runs/missing/summary" });
    expect(response.statusCode).toBe(404);
  });

  it("returns null sub-sections when no artifacts exist", async () => {
    const { app } = buildApp();
    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.plan).toBeNull();
    expect(body.planReview).toBeNull();
    expect(body.review).toBeNull();
    expect(body.executionReport).toBeNull();
    expect(body.run.id).toBe("run-1");
  });

  it("summarizes the plan, normalizing string/object/other risk shapes", async () => {
    const { app } = buildApp({
      findLatestByType: (_id, type) => {
        if (type === "Plan") {
          return Promise.resolve({
            version: 2,
            payloadJson: {
              summary: "Do the thing",
              confidence: 0.8,
              openQuestions: [{ id: "q1", question: "ok?", requiredForExecution: false }],
              steps: [{ id: "s1", title: "Step", description: "desc" }],
              risks: ["plain string risk", { description: "object risk" }, { weird: "shape" }],
              testPlan: "unit tests",
            },
          });
        }
        return Promise.resolve(null);
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = JSON.parse(response.body);
    expect(body.plan.summary).toBe("Do the thing");
    expect(body.plan.stepCount).toBe(1);
    expect(body.plan.riskCount).toBe(3);
    expect(body.plan.risks[0]).toBe("plain string risk");
    expect(body.plan.risks[1]).toBe("object risk");
    expect(body.plan.risks[2]).toBe('{"weird":"shape"}');
  });

  it("falls back to the artifact version as executionVersion when the payload omits it", async () => {
    const { app } = buildApp({
      findLatestByType: (_id, type) => {
        if (type === "ExecutionReport") {
          return Promise.resolve({ version: 3, payloadJson: { score: 0.5, scoreRationale: "ok" } });
        }
        return Promise.resolve(null);
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = JSON.parse(response.body);
    expect(body.executionReport.executionVersion).toBe(3);
    expect(body.executionReport.score).toBe(0.5);
  });

  it("includes planReview and review sub-sections verbatim when present", async () => {
    const { app } = buildApp({
      findLatestByType: (_id, type) => {
        if (type === "PlanReview") return Promise.resolve({ version: 1, payloadJson: { overallVerdict: "approved" } });
        if (type === "Review") return Promise.resolve({ version: 2, payloadJson: { overallVerdict: "changes_requested" } });
        return Promise.resolve(null);
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = JSON.parse(response.body);
    expect(body.planReview).toEqual({ version: 1, payload: { overallVerdict: "approved" } });
    expect(body.review).toEqual({ version: 2, payload: { overallVerdict: "changes_requested" } });
  });
});

describe("GET /api/processes", () => {
  it("returns all active processes when no runId filter is given", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ]);

    const response = await app.inject({ method: "GET", url: "/api/processes" });

    expect(JSON.parse(response.body).processes).toHaveLength(2);
  });

  it("filters processes by runId when provided", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ]);

    const response = await app.inject({ method: "GET", url: "/api/processes?runId=run-2" });

    const body = JSON.parse(response.body);
    expect(body.processes).toHaveLength(1);
    expect(body.processes[0].id).toBe("p2");
  });
});

describe("GET /api/processes/:id/output", () => {
  it("returns 404 when there is no output for the process", async () => {
    const { app } = buildApp();
    const response = await app.inject({ method: "GET", url: "/api/processes/missing/output" });
    expect(response.statusCode).toBe(404);
  });

  it("returns the process output when available", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue("some log output");

    const response = await app.inject({ method: "GET", url: "/api/processes/p1/output" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ processId: "p1", output: "some log output" });
  });
});

describe("GET /api/linear/pending", () => {
  it("returns 501 when no linearPollService is configured", async () => {
    const { app } = buildApp({ linearPollService: undefined });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(501);
  });

  it("returns the discovered pending issues", async () => {
    const linearPollService = { discoverPendingIssues: vi.fn().mockResolvedValue([{ id: "iss-1" }]) };
    const { app } = buildApp({ linearPollService });

    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ issues: [{ id: "iss-1" }] });
  });

  it("returns 500 when discovery throws", async () => {
    const linearPollService = { discoverPendingIssues: vi.fn().mockRejectedValue(new Error("linear down")) };
    const { app } = buildApp({ linearPollService });

    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body)).toEqual({ error: "linear down" });
  });
});

describe("POST /api/linear/ingest", () => {
  it("returns 501 when no linearPollService is configured", async () => {
    const { app } = buildApp({ linearPollService: undefined });
    const response = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: ["a"] } });
    expect(response.statusCode).toBe(501);
  });

  it("returns 400 when issueIds is missing or empty", async () => {
    const linearPollService = { startRunsForIssues: vi.fn() };
    const { app } = buildApp({ linearPollService });

    const response = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: [] } });

    expect(response.statusCode).toBe(400);
    expect(linearPollService.startRunsForIssues).not.toHaveBeenCalled();
  });

  it("starts runs for the given issue ids", async () => {
    const linearPollService = {
      startRunsForIssues: vi.fn().mockResolvedValue({ started: ["a"], skipped: [] }),
    };
    const { app } = buildApp({ linearPollService });

    const response = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: ["a"] } });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, started: ["a"], skipped: [] });
  });

  it("returns 500 when starting runs throws", async () => {
    const linearPollService = { startRunsForIssues: vi.fn().mockRejectedValue(new Error("db down")) };
    const { app } = buildApp({ linearPollService });

    const response = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: ["a"] } });

    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body)).toEqual({ error: "db down" });
  });
});

describe("GET /api/events/stream", () => {
  // This route holds the HTTP connection open for the life of the SSE stream
  // and never calls reply.raw.end(), so driving it through app.inject() (which
  // waits for the response to finish) would hang the test. Instead, capture
  // the raw route handler at registration time and invoke it directly against
  // minimal fake request/reply objects.
  function captureRouteHandlers() {
    const handlers = new Map<string, (request: unknown, reply: unknown) => unknown>();
    const fakeApp = {
      get: (path: string, handler: unknown) => handlers.set(`GET ${path}`, handler as never),
      post: (path: string, handler: unknown) => handlers.set(`POST ${path}`, handler as never),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    };
    return { fakeApp, handlers };
  }

  it("writes SSE headers, sends an initial comment, forwards dashboard events, heartbeats, and cleans up on close", () => {
    const { fakeApp, handlers } = captureRouteHandlers();
    const run = makeRun();
    const mockRunRepo = { findById: vi.fn().mockResolvedValue(run), findAll: vi.fn() };
    const mockArtifactRepo = { findByRunId: vi.fn(), findLatestByType: vi.fn().mockResolvedValue(null), create: vi.fn() };
    const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]), create: vi.fn() };
    const mockOrchestrator = {
      getRunRepo: () => mockRunRepo,
      getArtifactRepo: () => mockArtifactRepo,
      getEventRepo: () => mockEventRepo,
      getAgentSkillRepo: () => undefined,
    };
    const dashboardHandlers = new Map<string, (event: unknown) => void>();
    const mockEmitter = {
      on: vi.fn((event: string, handler: (event: unknown) => void) => dashboardHandlers.set(event, handler)),
      off: vi.fn((event: string) => dashboardHandlers.delete(event)),
    };
    const mockProcessRunner = { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() };

    registerApiRoutes(
      fakeApp as never,
      mockOrchestrator as never,
      mockEmitter as never,
      mockProcessRunner as never,
      undefined,
      {},
    );

    const streamHandler = handlers.get("GET /api/events/stream");
    expect(streamHandler).toBeDefined();

    const written: string[] = [];
    const rawRes = { writeHead: vi.fn(), write: vi.fn((chunk: string) => written.push(chunk)) };
    const rawReqHandlers = new Map<string, () => void>();
    const rawReq = { on: vi.fn((event: string, cb: () => void) => rawReqHandlers.set(event, cb)) };

    vi.useFakeTimers();
    try {
      streamHandler!({ raw: rawReq }, { raw: rawRes });

      expect(rawRes.writeHead).toHaveBeenCalledWith(
        200,
        expect.objectContaining({ "Content-Type": "text/event-stream" }),
      );
      expect(written[0]).toBe(":\n\n");
      expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));

      const dashboardHandler = dashboardHandlers.get("dashboard")!;
      dashboardHandler({ type: "run:created", runId: "run-1" });
      expect(written.some((w) => w.includes('"type":"run:created"'))).toBe(true);

      vi.advanceTimersByTime(15_000);
      expect(written.filter((w) => w === ":\n\n")).toHaveLength(2);

      rawReqHandlers.get("close")!();
      expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", dashboardHandler);
    } finally {
      vi.useRealTimers();
    }
  });
});
