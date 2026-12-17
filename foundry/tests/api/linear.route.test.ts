import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";

async function buildApp(opts: { withLinearPollService?: boolean } = {}) {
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

  const mockLinearPollService =
    opts.withLinearPollService === false
      ? undefined
      : {
          discoverPendingIssues: vi.fn().mockResolvedValue([]),
          startRunsForIssues: vi.fn().mockResolvedValue({ started: [], skipped: [] }),
        };

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
    mockLinearPollService as never,
  );

  await app.ready();
  return { app, mockLinearPollService };
}

describe("GET /api/linear/pending", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 501 when no LinearPollService is configured", async () => {
    const { app } = await buildApp({ withLinearPollService: false });

    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(response.statusCode).toBe(501);
    const body = JSON.parse(response.body) as { error: string };
    expect(body.error).toContain("Linear polling not available");
  });

  it("returns { issues } on success", async () => {
    const issues = [{ id: "LIN-1", title: "Issue 1" }];
    const { app, mockLinearPollService } = await buildApp();
    mockLinearPollService!.discoverPendingIssues.mockResolvedValue(issues);

    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ issues });
  });

  it("returns 500 when discoverPendingIssues throws", async () => {
    const { app, mockLinearPollService } = await buildApp();
    mockLinearPollService!.discoverPendingIssues.mockRejectedValue(
      new Error("Linear API unreachable"),
    );

    const response = await app.inject({ method: "GET", url: "/api/linear/pending" });

    expect(response.statusCode).toBe(500);
    const body = JSON.parse(response.body) as { error: string };
    expect(body.error).toBe("Linear API unreachable");
  });
});

describe("POST /api/linear/ingest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 501 when no LinearPollService is configured", async () => {
    const { app } = await buildApp({ withLinearPollService: false });

    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });

    expect(response.statusCode).toBe(501);
  });

  it("returns 400 when issueIds is missing", async () => {
    const { app } = await buildApp();

    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: {},
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body) as { error: string };
    expect(body.error).toContain("issueIds");
  });

  it("returns 400 when issueIds is an empty array", async () => {
    const { app } = await buildApp();

    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: [] },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 400 when issueIds is not an array", async () => {
    const { app } = await buildApp();

    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: "LIN-1" },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns { ok: true, started, skipped } on success", async () => {
    const { app, mockLinearPollService } = await buildApp();
    mockLinearPollService!.startRunsForIssues.mockResolvedValue({
      started: ["LIN-1"],
      skipped: ["LIN-2"],
    });

    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1", "LIN-2"] },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({
      ok: true,
      started: ["LIN-1"],
      skipped: ["LIN-2"],
    });
    expect(mockLinearPollService!.startRunsForIssues).toHaveBeenCalledWith(["LIN-1", "LIN-2"]);
  });

  it("returns 500 when startRunsForIssues throws", async () => {
    const { app, mockLinearPollService } = await buildApp();
    mockLinearPollService!.startRunsForIssues.mockRejectedValue(new Error("DB write failed"));

    const response = await app.inject({
      method: "POST",
      url: "/api/linear/ingest",
      payload: { issueIds: ["LIN-1"] },
    });

    expect(response.statusCode).toBe(500);
    const body = JSON.parse(response.body) as { error: string };
    expect(body.error).toBe("DB write failed");
  });
});
