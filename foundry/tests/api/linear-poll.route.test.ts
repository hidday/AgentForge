import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";

interface BuildAppOptions {
  withLinearPollService?: boolean;
  discoverPendingIssuesImpl?: () => Promise<unknown[]>;
  startRunsForIssuesImpl?: () => Promise<unknown>;
  activeProcesses?: { id: string; runId: string }[];
  processOutput?: string | null;
}

async function buildApp(opts: BuildAppOptions = {}) {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn(), create: vi.fn() };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue(opts.activeProcesses ?? []),
    getProcessOutput: vi.fn().mockReturnValue(opts.processOutput ?? null),
  };

  const discoverPendingIssues = vi.fn(opts.discoverPendingIssuesImpl ?? (async () => []));
  const startRunsForIssues = vi.fn(opts.startRunsForIssuesImpl ?? (async () => ({ started: [] })));
  const linearPollService = opts.withLinearPollService
    ? { discoverPendingIssues, startRunsForIssues }
    : undefined;

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
    linearPollService as never,
  );
  await app.ready();

  return { app, discoverPendingIssues, startRunsForIssues, mockProcessRunner };
}

describe("GET /api/processes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns all active processes when no runId filter is given", async () => {
    const { app } = await buildApp({
      activeProcesses: [
        { id: "p1", runId: "run-1" },
        { id: "p2", runId: "run-2" },
      ],
    });
    const response = await app.inject({ method: "GET", url: "/api/processes" });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).processes).toHaveLength(2);
  });

  it("filters active processes by runId when provided as a query param", async () => {
    const { app } = await buildApp({
      activeProcesses: [
        { id: "p1", runId: "run-1" },
        { id: "p2", runId: "run-2" },
      ],
    });
    const response = await app.inject({ method: "GET", url: "/api/processes?runId=run-2" });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.processes).toHaveLength(1);
    expect(body.processes[0].id).toBe("p2");
  });
});

describe("GET /api/processes/:id/output", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 404 when the process has no output available", async () => {
    const { app } = await buildApp({ processOutput: null });
    const response = await app.inject({ method: "GET", url: "/api/processes/proc-1/output" });
    expect(response.statusCode).toBe(404);
    expect(JSON.parse(response.body).error).toContain("not found");
  });

  it("returns the process output when available", async () => {
    const { app } = await buildApp({ processOutput: "line1\nline2\n" });
    const response = await app.inject({ method: "GET", url: "/api/processes/proc-1/output" });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.processId).toBe("proc-1");
    expect(body.output).toBe("line1\nline2\n");
  });
});

describe("GET /api/linear/pending", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 501 when no linearPollService is configured", async () => {
    const { app } = await buildApp({ withLinearPollService: false });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(501);
    expect(JSON.parse(response.body).error).toContain("LINEAR_API_KEY");
  });

  it("returns discovered issues on success", async () => {
    const { app } = await buildApp({
      withLinearPollService: true,
      discoverPendingIssuesImpl: async () => [{ id: "LIN-1" }, { id: "LIN-2" }],
    });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body).issues).toEqual([{ id: "LIN-1" }, { id: "LIN-2" }]);
  });

  it("returns 500 with the error message when discovery fails", async () => {
    const { app } = await buildApp({
      withLinearPollService: true,
      discoverPendingIssuesImpl: async () => {
        throw new Error("Linear API unreachable");
      },
    });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toBe("Linear API unreachable");
  });

  it("returns 500 with a stringified error when a non-Error is thrown", async () => {
    const { app } = await buildApp({
      withLinearPollService: true,
      discoverPendingIssuesImpl: async () => {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw "boom";
      },
    });
    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });
    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toBe("boom");
  });
});

describe("POST /api/linear/ingest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 501 when no linearPollService is configured", async () => {
    const { app } = await buildApp({ withLinearPollService: false });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });
    expect(response.statusCode).toBe(501);
    expect(JSON.parse(response.body).error).toContain("LINEAR_API_KEY");
  });

  it("returns 400 when issueIds is missing", async () => {
    const { app } = await buildApp({ withLinearPollService: true });
    const response = await app.inject({ method: "POST", url: "/api/linear/ingest", payload: {} });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error).toContain("issueIds");
  });

  it("returns 400 when issueIds is not an array", async () => {
    const { app } = await buildApp({ withLinearPollService: true });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: "LIN-1" },
    });
    expect(response.statusCode).toBe(400);
  });

  it("returns 400 when issueIds is an empty array", async () => {
    const { app } = await buildApp({ withLinearPollService: true });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: [] },
    });
    expect(response.statusCode).toBe(400);
  });

  it("starts runs for the given issue ids and returns ok with the result", async () => {
    const { app, startRunsForIssues } = await buildApp({
      withLinearPollService: true,
      startRunsForIssuesImpl: async () => ({ started: ["run-1"], skipped: [] }),
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1", "LIN-2"] },
    });
    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.ok).toBe(true);
    expect(body.started).toEqual(["run-1"]);
    expect(startRunsForIssues).toHaveBeenCalledWith(["LIN-1", "LIN-2"]);
  });

  it("returns 500 with the error message when starting runs fails", async () => {
    const { app } = await buildApp({
      withLinearPollService: true,
      startRunsForIssuesImpl: async () => {
        throw new Error("DB unavailable");
      },
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });
    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).error).toBe("DB unavailable");
  });
});
