import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import type { ActiveProcess } from "../../src/runtime/processRunner.js";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 1234,
    command: "claude",
    runId: "run-1",
    stage: "planning",
    runtime: "claude-code",
    startedAt: new Date().toISOString(),
    elapsedMs: 1000,
    ...overrides,
  };
}

async function buildApp() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn() };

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
  return { app, mockProcessRunner };
}

describe("GET /api/processes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns every active process when no runId query param is given", async () => {
    const processes = [makeProcess({ id: "p1", runId: "run-1" }), makeProcess({ id: "p2", runId: "run-2" })];
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue(processes);

    const response = await app.inject({ method: "GET", url: "/api/processes" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as { processes: ActiveProcess[] };
    expect(body.processes).toHaveLength(2);
  });

  it("filters active processes by the runId query param", async () => {
    const processes = [makeProcess({ id: "p1", runId: "run-1" }), makeProcess({ id: "p2", runId: "run-2" })];
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue(processes);

    const response = await app.inject({ method: "GET", url: "/api/processes?runId=run-2" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as { processes: ActiveProcess[] };
    expect(body.processes).toHaveLength(1);
    expect(body.processes[0].id).toBe("p2");
  });

  it("returns an empty list when the runId filter matches nothing", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([makeProcess({ runId: "run-1" })]);

    const response = await app.inject({ method: "GET", url: "/api/processes?runId=no-match" });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body) as { processes: ActiveProcess[] };
    expect(body.processes).toEqual([]);
  });
});

describe("GET /api/processes/:id/output", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when there is no output available for the process", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue(null);

    const response = await app.inject({ method: "GET", url: "/api/processes/unknown/output" });

    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body)).toEqual({
      error: "Process not found or no output available",
    });
  });

  it("returns { processId, output } when output is available", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue("some log output");

    const response = await app.inject({ method: "GET", url: "/api/processes/proc-1/output" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({
      processId: "proc-1",
      output: "some log output",
    });
    expect(mockProcessRunner.getProcessOutput).toHaveBeenCalledWith("proc-1");
  });

  it("treats an empty-string output as available (not a 404)", async () => {
    const { app, mockProcessRunner } = await buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue("");

    const response = await app.inject({ method: "GET", url: "/api/processes/proc-1/output" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ processId: "proc-1", output: "" });
  });
});
