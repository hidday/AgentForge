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
    linearIssueTitle: "title",
    linearIssueUrl: "https://linear.app/team/issue/LIN-1",
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: 7,
    state: RunState.ReadyForHumanReview,
    planVersion: 2,
    approvedPlanVersion: 2,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 4,
    createdAt: new Date("2024-01-01T00:00:00.000Z"),
    updatedAt: new Date("2024-01-02T00:00:00.000Z"),
    ...overrides,
  };
}

function artifact(type: string, version: number, payloadJson: unknown) {
  return { id: `art-${type}-${version}`, runId: "run-1", type, version, payloadJson, rawText: "", createdAt: new Date() };
}

async function buildApp() {
  const mockRunRepo = { findById: vi.fn() };
  const mockArtifactRepo = {
    findByRunId: vi.fn().mockResolvedValue([]),
    findLatestByType: vi.fn().mockResolvedValue(null),
  };
  const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]) };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn() };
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
  );
  await app.ready();

  return { app, mockRunRepo, mockArtifactRepo };
}

describe("GET /api/runs/:id/summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when the run does not exist", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);

    const res = await app.inject({ method: "GET", url: "/api/runs/missing/summary" });

    expect(res.statusCode).toBe(404);
  });

  it("returns null plan/planReview/review/executionReport when no artifacts exist", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.plan).toBeNull();
    expect(body.planReview).toBeNull();
    expect(body.review).toBeNull();
    expect(body.executionReport).toBeNull();
    expect(body.run).toMatchObject({
      id: "run-1",
      state: RunState.ReadyForHumanReview,
      repo: "test-repo",
      branchName: "ai/run-1",
      prNumber: 7,
    });
    expect(body.run.linearIssue).toEqual({
      id: "LIN-1",
      identifier: "LIN-1",
      title: "title",
      url: "https://linear.app/team/issue/LIN-1",
      description: "desc",
    });
  });

  it("maps plan steps, risks (string form) and testPlan when a Plan artifact exists", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve(
          artifact("Plan", 2, {
            summary: "Do the thing",
            confidence: 0.8,
            openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
            steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
            risks: ["Risk as plain string"],
            testPlan: "Run the suite",
          }),
        );
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = res.json();
    expect(body.plan).toEqual({
      version: 2,
      summary: "Do the thing",
      confidence: 0.8,
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      stepCount: 1,
      steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
      risks: ["Risk as plain string"],
      riskCount: 1,
      testPlan: "Run the suite",
    });
  });

  it("extracts risk description from object-shaped risks", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve(
          artifact("Plan", 1, {
            summary: "s",
            confidence: 0.5,
            steps: [],
            risks: [{ description: "Object risk description" }],
          }),
        );
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.json().plan.risks).toEqual(["Object risk description"]);
  });

  it("falls back to JSON.stringify for risks that are neither strings nor { description }", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve(
          artifact("Plan", 1, {
            summary: "s",
            confidence: 0.5,
            steps: [],
            risks: [{ severity: "high" }],
          }),
        );
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.json().plan.risks).toEqual([JSON.stringify({ severity: "high" })]);
  });

  it("includes planReview and review payloads when present", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "PlanReview") {
        return Promise.resolve(artifact("PlanReview", 1, { overallVerdict: "approved" }));
      }
      if (type === "Review") {
        return Promise.resolve(artifact("Review", 1, { overallVerdict: "approved" }));
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    const body = res.json();
    expect(body.planReview).toEqual({ version: 1, payload: { overallVerdict: "approved" } });
    expect(body.review).toEqual({ version: 1, payload: { overallVerdict: "approved" } });
  });

  it("derives executionReport.executionVersion from the payload when present, else from artifact version", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") {
        return Promise.resolve(
          artifact("ExecutionReport", 3, { executionVersion: 9, score: 0.9, scoreRationale: "great" }),
        );
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.json().executionReport).toEqual({
      version: 3,
      executionVersion: 9,
      score: 0.9,
      scoreRationale: "great",
      payload: { executionVersion: 9, score: 0.9, scoreRationale: "great" },
    });
  });

  it("falls back executionVersion to the artifact version when payload has none", async () => {
    const { app, mockRunRepo, mockArtifactRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockArtifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") {
        return Promise.resolve(artifact("ExecutionReport", 5, { score: 0.3 }));
      }
      return Promise.resolve(null);
    });

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/summary" });

    expect(res.json().executionReport.executionVersion).toBe(5);
  });
});
