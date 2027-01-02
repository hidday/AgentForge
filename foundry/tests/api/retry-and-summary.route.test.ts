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
    createdAt: new Date("2025-01-01T00:00:00Z"),
    updatedAt: new Date("2025-01-01T00:00:00Z"),
    ...overrides,
  };
}

interface BuildAppOptions {
  run?: ReturnType<typeof makeRun> | null;
  artifacts?: Record<string, unknown>;
}

async function buildApp(opts: BuildAppOptions = {}) {
  const mockRunRepo = {
    findById: vi.fn().mockResolvedValue(opts.run === undefined ? makeRun() : opts.run),
  };
  const artifactsByType = opts.artifacts ?? {};
  const mockArtifactRepo = {
    findLatestByType: vi.fn((_runId: string, type: string) =>
      Promise.resolve(artifactsByType[type] ?? null),
    ),
  };
  const mockEventRepo = { findByRunId: vi.fn(), create: vi.fn() };

  const orchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    retryRun: vi.fn().mockResolvedValue(undefined),
    runPlanning: vi.fn().mockResolvedValue(undefined),
    runPlanRevision: vi.fn().mockResolvedValue(undefined),
    runPlanReview: vi.fn().mockResolvedValue(undefined),
    runExecution: vi.fn().mockResolvedValue(undefined),
    runReview: vi.fn().mockResolvedValue(undefined),
    runRemediation: vi.fn().mockResolvedValue(undefined),
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(app, orchestrator as never, mockEmitter as never, mockProcessRunner as never);
  await app.ready();

  return { app, orchestrator, mockArtifactRepo };
}

describe("POST /api/runs/:id/actions/retry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when the run does not exist", async () => {
    const { app } = await buildApp({ run: null });
    const response = await app.inject({ method: "POST", url: "/api/runs/missing/actions/retry" });
    expect(response.statusCode).toBe(404);
  });

  it("returns 400 for a non-retryable state (e.g. Done)", async () => {
    const { app, orchestrator } = await buildApp({ run: makeRun({ state: RunState.Done }) });
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error).toContain("Done");
    expect(orchestrator.retryRun).not.toHaveBeenCalled();
  });

  it.each([
    [RunState.Todo, "retryRun"],
    [RunState.Planning, "runPlanning"],
    [RunState.PlanRevision, "runPlanRevision"],
    [RunState.PlanReview, "runPlanReview"],
    [RunState.Implementing, "runExecution"],
    [RunState.AIReview, "runReview"],
    [RunState.AddressingReview, "runRemediation"],
  ] as const)("triggers %s -> %s and returns ok immediately", async (state, method) => {
    const { app, orchestrator } = await buildApp({ run: makeRun({ state }) });
    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body).toEqual({ ok: true, runId: "run-1", state, retrying: true });
    expect(orchestrator[method]).toHaveBeenCalledWith("run-1");
  });

  it("does not propagate a rejection from the fire-and-forget retry trigger", async () => {
    const { app, orchestrator } = await buildApp({ run: makeRun({ state: RunState.Todo }) });
    orchestrator.retryRun.mockRejectedValue(new Error("planner crashed"));

    const response = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/retry" });

    expect(response.statusCode).toBe(200);
    await new Promise((resolve) => setImmediate(resolve));
  });
});

describe("GET /api/runs/:id/summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when the run does not exist", async () => {
    const { app } = await buildApp({ run: null });
    const response = await app.inject({ method: "GET", url: "/api/runs/missing/summary" });
    expect(response.statusCode).toBe(404);
  });

  it("returns a run summary with null plan/review/executionReport when no artifacts exist", async () => {
    const { app } = await buildApp({ run: makeRun() });
    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.run.id).toBe("run-1");
    expect(body.run.linearIssue.identifier).toBe("LIN-1");
    expect(body.plan).toBeNull();
    expect(body.planReview).toBeNull();
    expect(body.review).toBeNull();
    expect(body.executionReport).toBeNull();
  });

  it("shapes plan data including string and object-shaped risks", async () => {
    const { app } = await buildApp({
      run: makeRun(),
      artifacts: {
        Plan: {
          version: 2,
          payloadJson: {
            summary: "Add login flow",
            confidence: 0.8,
            openQuestions: [{ id: "q1", question: "Which provider?", requiredForExecution: true }],
            steps: [{ id: "s1", title: "Step 1", description: "do it" }],
            risks: ["plain risk", { description: "object risk" }, 42],
            testPlan: "run the tests",
          },
        },
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });
    const body = JSON.parse(response.body);

    expect(body.plan.version).toBe(2);
    expect(body.plan.summary).toBe("Add login flow");
    expect(body.plan.stepCount).toBe(1);
    expect(body.plan.steps).toEqual([{ id: "s1", title: "Step 1", description: "do it" }]);
    expect(body.plan.risks).toEqual(["plain risk", "object risk", "42"]);
    expect(body.plan.riskCount).toBe(3);
  });

  it("defaults openQuestions/steps to empty arrays when absent from the plan payload", async () => {
    const { app } = await buildApp({
      run: makeRun(),
      artifacts: { Plan: { version: 1, payloadJson: { summary: "s", confidence: 0.5 } } },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });
    const body = JSON.parse(response.body);

    expect(body.plan.openQuestions).toEqual([]);
    expect(body.plan.steps).toEqual([]);
    expect(body.plan.riskCount).toBe(0);
  });

  it("includes planReview and review payloads when present", async () => {
    const { app } = await buildApp({
      run: makeRun(),
      artifacts: {
        PlanReview: { version: 1, payloadJson: { verdict: "approved" } },
        Review: { version: 3, payloadJson: { overallVerdict: "approved" } },
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });
    const body = JSON.parse(response.body);

    expect(body.planReview).toEqual({ version: 1, payload: { verdict: "approved" } });
    expect(body.review).toEqual({ version: 3, payload: { overallVerdict: "approved" } });
  });

  it("derives executionVersion from the artifact version when the payload omits it", async () => {
    const { app } = await buildApp({
      run: makeRun(),
      artifacts: {
        ExecutionReport: { version: 4, payloadJson: { score: 0.9, scoreRationale: "good" } },
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });
    const body = JSON.parse(response.body);

    expect(body.executionReport.executionVersion).toBe(4);
    expect(body.executionReport.score).toBe(0.9);
    expect(body.executionReport.scoreRationale).toBe("good");
  });

  it("prefers an explicit executionVersion from the payload over the artifact version", async () => {
    const { app } = await buildApp({
      run: makeRun(),
      artifacts: {
        ExecutionReport: { version: 4, payloadJson: { executionVersion: 2, score: 0.9 } },
      },
    });

    const response = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });
    const body = JSON.parse(response.body);

    expect(body.executionReport.executionVersion).toBe(2);
  });
});
