import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import type { LinearPollService } from "../../src/sync/linearPoll.js";

function buildApp(linearPollService?: Partial<LinearPollService>) {
  const mockRunRepo = { findAll: vi.fn(), findById: vi.fn() };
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
    linearPollService as never,
  );
  return { app, mockProcessRunner };
}

describe("GET /api/processes", () => {
  it("returns all active processes when no runId filter is given", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ]);
    const response = await app.inject({ method: "GET", url: "/api/processes" });
    expect(response.statusCode).toBe(200);
    expect(response.json().processes).toHaveLength(2);
  });

  it("filters active processes by runId when provided", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getActiveProcesses.mockReturnValue([
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ]);
    const response = await app.inject({ method: "GET", url: "/api/processes?runId=run-2" });
    expect(response.statusCode).toBe(200);
    const { processes } = response.json() as { processes: { id: string }[] };
    expect(processes).toEqual([{ id: "p2", runId: "run-2" }]);
  });
});

describe("GET /api/processes/:id/output", () => {
  it("returns 404 when no output is available for the process", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue(null);
    const response = await app.inject({ method: "GET", url: "/api/processes/missing/output" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Process not found or no output available" });
  });

  it("returns the process output when available", async () => {
    const { app, mockProcessRunner } = buildApp();
    mockProcessRunner.getProcessOutput.mockReturnValue("stdout chunk");
    const response = await app.inject({ method: "GET", url: "/api/processes/proc-1/output" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ processId: "proc-1", output: "stdout chunk" });
  });
});

describe("GET /api/linear/pending", () => {
  it("returns 501 when no LinearPollService is configured", async () => {
    const { app } = buildApp(undefined);
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(501);
    expect(response.json().error).toContain("LINEAR_API_KEY");
  });

  it("returns discovered issues on success", async () => {
    const discoverPendingIssues = vi.fn().mockResolvedValue([{ id: "issue-1" }]);
    const { app } = buildApp({ discoverPendingIssues });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ issues: [{ id: "issue-1" }] });
  });

  it("returns 500 with the error message when discovery throws", async () => {
    const discoverPendingIssues = vi.fn().mockRejectedValue(new Error("Linear API down"));
    const { app } = buildApp({ discoverPendingIssues });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "Linear API down" });
  });
});

describe("POST /api/linear/ingest", () => {
  it("returns 501 when no LinearPollService is configured", async () => {
    const { app } = buildApp(undefined);
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["issue-1"] },
    });
    expect(response.statusCode).toBe(501);
  });

  it("returns 400 when issueIds is missing", async () => {
    const { app } = buildApp({ startRunsForIssues: vi.fn() });
    const response = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: {} });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toContain("issueIds");
  });

  it("returns 400 when issueIds is an empty array", async () => {
    const { app } = buildApp({ startRunsForIssues: vi.fn() });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: [] },
    });
    expect(response.statusCode).toBe(400);
  });

  it("returns 400 when issueIds is not an array", async () => {
    const { app } = buildApp({ startRunsForIssues: vi.fn() });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: "issue-1" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("starts runs for the given issueIds and returns ok + result on success", async () => {
    const startRunsForIssues = vi.fn().mockResolvedValue({ started: ["issue-1"], skipped: [] });
    const { app } = buildApp({ startRunsForIssues });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["issue-1"] },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, started: ["issue-1"], skipped: [] });
    expect(startRunsForIssues).toHaveBeenCalledWith(["issue-1"]);
  });

  it("returns 500 with the error message when starting runs throws", async () => {
    const startRunsForIssues = vi.fn().mockRejectedValue(new Error("DB unavailable"));
    const { app } = buildApp({ startRunsForIssues });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["issue-1"] },
    });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ error: "DB unavailable" });
  });
});
