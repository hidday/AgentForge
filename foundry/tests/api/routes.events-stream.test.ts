import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { registerApiRoutes } from "../../src/api/routes.js";

type RouteHandler = (request: unknown, reply: unknown) => unknown;

function buildFakeApp() {
  const routes = new Map<string, RouteHandler>();
  const fakeApp = {
    get: vi.fn((path: string, handler: RouteHandler) => {
      routes.set(path, handler);
    }),
    post: vi.fn(),
    log: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
  };
  return { fakeApp, routes };
}

function buildFakeReply() {
  return {
    raw: {
      writeHead: vi.fn(),
      write: vi.fn(),
    },
  };
}

describe("GET /api/events/stream (SSE)", () => {
  let dashboardHandlers: Array<(event: unknown) => void>;
  let mockEmitter: { on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.useFakeTimers();
    dashboardHandlers = [];
    mockEmitter = {
      on: vi.fn((event: string, handler: (e: unknown) => void) => {
        if (event === "dashboard") dashboardHandlers.push(handler);
      }),
      off: vi.fn(),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function register() {
    const { fakeApp, routes } = buildFakeApp();
    const mockOrchestrator = {
      getRunRepo: () => ({ findById: vi.fn(), findAll: vi.fn() }),
      getArtifactRepo: () => ({ findByRunId: vi.fn() }),
      getEventRepo: () => ({ findByRunId: vi.fn() }),
    };
    const mockProcessRunner = { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() };

    registerApiRoutes(
      fakeApp as never,
      mockOrchestrator as never,
      mockEmitter as never,
      mockProcessRunner as never,
    );

    const handler = routes.get("/api/events/stream");
    if (!handler) throw new Error("SSE route was not registered");
    return handler;
  }

  it("writes SSE headers and an initial comment, then registers a dashboard listener", () => {
    const handler = register();
    const reply = buildFakeReply();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, reply);

    expect(reply.raw.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(reply.raw.write).toHaveBeenCalledWith(":\n\n");
    expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));
  });

  it("forwards dashboard events to the client as SSE 'data:' frames", () => {
    const handler = register();
    const reply = buildFakeReply();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, reply);

    const event = {
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "test-repo",
      timestamp: "2026-01-01T00:00:00.000Z",
    };
    dashboardHandlers[0]!(event);

    expect(reply.raw.write).toHaveBeenCalledWith(`data: ${JSON.stringify(event)}\n\n`);
  });

  it("writes a heartbeat comment every 15 seconds", () => {
    const handler = register();
    const reply = buildFakeReply();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, reply);
    reply.raw.write.mockClear();

    vi.advanceTimersByTime(15_000);
    expect(reply.raw.write).toHaveBeenCalledWith(":\n\n");

    reply.raw.write.mockClear();
    vi.advanceTimersByTime(15_000);
    expect(reply.raw.write).toHaveBeenCalledWith(":\n\n");
  });

  it("clears the heartbeat and unsubscribes the dashboard listener when the request closes", () => {
    const handler = register();
    const reply = buildFakeReply();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, reply);
    const dashboardHandler = dashboardHandlers[0]!;

    rawReq.emit("close");

    expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", dashboardHandler);

    reply.raw.write.mockClear();
    vi.advanceTimersByTime(60_000);
    // Heartbeat interval was cleared on close, so no further writes occur.
    expect(reply.raw.write).not.toHaveBeenCalled();
  });

  it("supports multiple independent connections without cross-talk", () => {
    const handler = register();
    const replyA = buildFakeReply();
    const replyB = buildFakeReply();
    const reqA = new EventEmitter();
    const reqB = new EventEmitter();

    handler({ raw: reqA }, replyA);
    handler({ raw: reqB }, replyB);

    expect(dashboardHandlers).toHaveLength(2);

    const event = { type: "run:questions-answered", runId: "run-x", questionCount: 1, timestamp: "t" };
    dashboardHandlers[0]!(event);

    expect(replyA.raw.write).toHaveBeenCalledWith(`data: ${JSON.stringify(event)}\n\n`);
    expect(replyB.raw.write).not.toHaveBeenCalledWith(`data: ${JSON.stringify(event)}\n\n`);

    reqA.emit("close");
    expect(mockEmitter.off).toHaveBeenCalledTimes(1);
  });
});
