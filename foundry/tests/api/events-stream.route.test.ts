import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { registerApiRoutes } from "../../src/api/routes.js";
import type { DashboardEvent } from "../../src/api/runEventEmitter.js";

// The SSE route writes directly to the raw http response and never calls
// reply.send()/ends the stream, so it cannot be exercised through Fastify's
// `.inject()` (which waits for the response to finish). Instead we register
// the routes against a minimal stub that just records each handler by path,
// then invoke the "/api/events/stream" handler directly with hand-rolled
// request/reply doubles, giving us full control over the raw stream and timers.
type Handler = (request: unknown, reply: unknown) => unknown;

function buildCapturingApp() {
  const routes = new Map<string, Handler>();
  const fakeApp = {
    get: (path: string, handler: Handler) => {
      routes.set(`GET ${path}`, handler);
    },
    post: (path: string, handler: Handler) => {
      routes.set(`POST ${path}`, handler);
    },
    log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };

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

  registerApiRoutes(
    fakeApp as never,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
  );

  return { routes, mockEmitter };
}

describe("GET /api/events/stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes SSE headers and an initial comment on connect", () => {
    const { routes } = buildCapturingApp();
    const handler = routes.get("GET /api/events/stream");
    expect(handler).toBeDefined();

    const writeHead = vi.fn();
    const write = vi.fn();
    const reply = { raw: { writeHead, write } };
    const request = { raw: { on: vi.fn() } };

    handler!(request, reply);

    expect(writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(write).toHaveBeenCalledWith(":\n\n");
  });

  it("subscribes to the emitter's dashboard channel and forwards events to the client as SSE data frames", () => {
    const { routes, mockEmitter } = buildCapturingApp();
    const handler = routes.get("GET /api/events/stream")!;

    const write = vi.fn();
    const reply = { raw: { writeHead: vi.fn(), write } };
    const request = { raw: { on: vi.fn() } };

    handler(request, reply);

    expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));
    const dashboardHandler = mockEmitter.on.mock.calls[0][1] as (event: DashboardEvent) => void;

    const event: DashboardEvent = {
      type: "run:chat-reply",
      runId: "run-1",
      reply: "hi there",
      durationMs: 42,
      timestamp: "2026-01-01T00:00:00.000Z",
    };
    dashboardHandler(event);

    expect(write).toHaveBeenCalledWith(`data: ${JSON.stringify(event)}\n\n`);
  });

  it("writes a heartbeat comment every 15 seconds", () => {
    const { routes } = buildCapturingApp();
    const handler = routes.get("GET /api/events/stream")!;

    const write = vi.fn();
    const reply = { raw: { writeHead: vi.fn(), write } };
    const request = { raw: { on: vi.fn() } };

    handler(request, reply);
    write.mockClear(); // drop the initial ":\n\n" comment

    vi.advanceTimersByTime(15_000);
    expect(write).toHaveBeenNthCalledWith(1, ":\n\n");

    vi.advanceTimersByTime(15_000);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it("clears the heartbeat interval and unsubscribes from the emitter when the client disconnects", () => {
    const { routes, mockEmitter } = buildCapturingApp();
    const handler = routes.get("GET /api/events/stream")!;

    const write = vi.fn();
    const closeListeners: Array<() => void> = [];
    const reply = { raw: { writeHead: vi.fn(), write } };
    const request = {
      raw: {
        on: (eventName: string, cb: () => void) => {
          if (eventName === "close") closeListeners.push(cb);
        },
      },
    };

    handler(request, reply);
    const dashboardHandler = mockEmitter.on.mock.calls[0][1];

    expect(closeListeners).toHaveLength(1);
    closeListeners[0]();

    expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", dashboardHandler);

    // No further heartbeat writes should occur once the interval is cleared.
    write.mockClear();
    vi.advanceTimersByTime(60_000);
    expect(write).not.toHaveBeenCalled();
  });
});
