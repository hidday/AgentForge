import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunEventEmitter } from "../../src/api/runEventEmitter.js";

async function buildApp(opts: {
  linearPollService?: Record<string, unknown>;
  processRunnerOverrides?: Record<string, unknown>;
  emitter?: RunEventEmitter;
} = {}) {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn() };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };

  const emitter = opts.emitter ?? new RunEventEmitter();

  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
    ...opts.processRunnerOverrides,
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    emitter,
    mockProcessRunner as never,
    opts.linearPollService as never,
  );
  await app.ready();
  return { app, emitter, mockProcessRunner };
}

describe("GET /api/processes", () => {
  it("returns all active processes when no runId filter is given", async () => {
    const processes = [
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ];
    const { app } = await buildApp({ processRunnerOverrides: { getActiveProcesses: vi.fn().mockReturnValue(processes) } });

    const res = await app.inject({ method: "GET", url: "/api/processes" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ processes });
  });

  it("filters active processes by runId querystring", async () => {
    const processes = [
      { id: "p1", runId: "run-1" },
      { id: "p2", runId: "run-2" },
    ];
    const { app } = await buildApp({ processRunnerOverrides: { getActiveProcesses: vi.fn().mockReturnValue(processes) } });

    const res = await app.inject({ method: "GET", url: "/api/processes?runId=run-2" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ processes: [{ id: "p2", runId: "run-2" }] });
  });
});

describe("GET /api/processes/:id/output", () => {
  it("returns 404 when no output is available", async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: "GET", url: "/api/processes/p1/output" });

    expect(res.statusCode).toBe(404);
  });

  it("returns the output when available", async () => {
    const { app } = await buildApp({
      processRunnerOverrides: { getProcessOutput: vi.fn().mockReturnValue("stdout contents") },
    });

    const res = await app.inject({ method: "GET", url: "/api/processes/p1/output" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ processId: "p1", output: "stdout contents" });
  });
});

describe("GET /api/linear/pending", () => {
  it("returns 501 when no linear poll service is configured", async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(501);
  });

  it("returns discovered issues when the service succeeds", async () => {
    const discoverPendingIssues = vi.fn().mockResolvedValue([{ id: "LIN-1" }]);
    const { app } = await buildApp({ linearPollService: { discoverPendingIssues } });

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ issues: [{ id: "LIN-1" }] });
  });

  it("returns 500 when the service throws", async () => {
    const discoverPendingIssues = vi.fn().mockRejectedValue(new Error("Linear API down"));
    const { app } = await buildApp({ linearPollService: { discoverPendingIssues } });

    const res = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Linear API down" });
  });
});

describe("POST /api/linear/ingest", () => {
  it("returns 501 when no linear poll service is configured", async () => {
    const { app } = await buildApp();

    const res = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: ["LIN-1"] } });

    expect(res.statusCode).toBe(501);
  });

  it("returns 400 when issueIds is missing or empty", async () => {
    const { app } = await buildApp({ linearPollService: { startRunsForIssues: vi.fn() } });

    const res = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: [] } });

    expect(res.statusCode).toBe(400);
  });

  it("starts runs for the given issue ids and returns the result", async () => {
    const startRunsForIssues = vi.fn().mockResolvedValue({ started: ["LIN-1"], skipped: [] });
    const { app } = await buildApp({ linearPollService: { startRunsForIssues } });

    const res = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: ["LIN-1"] } });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, started: ["LIN-1"], skipped: [] });
    expect(startRunsForIssues).toHaveBeenCalledWith(["LIN-1"]);
  });

  it("returns 500 when startRunsForIssues throws", async () => {
    const startRunsForIssues = vi.fn().mockRejectedValue(new Error("db unavailable"));
    const { app } = await buildApp({ linearPollService: { startRunsForIssues } });

    const res = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: { issueIds: ["LIN-1"] } });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "db unavailable" });
  });
});

// The SSE route never ends its response (it streams until the client
// disconnects), so Fastify's `inject()` helper — which waits for the
// response to finish — hangs forever on it. Boot a real HTTP server and
// use fetch + AbortController to simulate a client connecting and leaving,
// the same way a real EventSource consumer would.
describe("GET /api/events/stream", () => {
  it("responds with an SSE content-type and streams the initial keep-alive comment", async () => {
    const emitter = new RunEventEmitter();
    const { app } = await buildApp({ emitter });
    await app.listen({ port: 0 });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const controller = new AbortController();

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/events/stream`, {
        signal: controller.signal,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/event-stream");
      expect(res.headers.get("cache-control")).toBe("no-cache");

      const reader = res.body!.getReader();
      const { value } = await reader.read();
      expect(new TextDecoder().decode(value)).toContain(":\n\n");
    } finally {
      controller.abort();
      await app.close();
    }
  });

  it("streams a dashboard event emitted while connected, and removes the listener after the client disconnects", async () => {
    const emitter = new RunEventEmitter();
    const offSpy = vi.spyOn(emitter, "off");
    const { app } = await buildApp({ emitter });
    await app.listen({ port: 0 });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const controller = new AbortController();

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/events/stream`, {
        signal: controller.signal,
      });
      const reader = res.body!.getReader();
      await reader.read(); // initial keep-alive comment

      emitter.emitRunCreated("run-1", "LIN-1", "org/repo");
      const { value } = await reader.read();
      const chunk = new TextDecoder().decode(value);
      expect(chunk).toContain("data: ");
      expect(JSON.parse(chunk.slice("data: ".length).trim())).toMatchObject({
        type: "run:created",
        runId: "run-1",
      });

      controller.abort();
      // Give the server a moment to observe the aborted connection and fire
      // request.raw's 'close' event before we tear the server down.
      await new Promise((resolve) => setTimeout(resolve, 100));
      await app.close();

      expect(offSpy).toHaveBeenCalledWith("dashboard", expect.any(Function));
      expect(emitter.listenerCount("dashboard")).toBe(0);
    } finally {
      controller.abort();
      await app.close().catch(() => undefined);
    }
  });
});
