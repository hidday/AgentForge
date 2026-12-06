import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import type { FastifyInstance } from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunEventEmitter } from "../../src/api/runEventEmitter.js";

/**
 * The SSE route writes directly to the raw http response and never calls
 * reply.send()/end(), so it can't be driven through Fastify's .inject().
 * Instead we capture the handler registered for the route on a minimal
 * stub "app" and invoke it directly with mocked raw request/response
 * objects, per the established approach for streaming handlers.
 */
function buildStubApp() {
  const routes = new Map<string, (request: unknown, reply: unknown) => void>();
  const stubApp = {
    get: vi.fn((path: string, handler: (request: unknown, reply: unknown) => void) => {
      routes.set(`GET ${path}`, handler);
    }),
    post: vi.fn((path: string, handler: (request: unknown, reply: unknown) => void) => {
      routes.set(`POST ${path}`, handler);
    }),
    log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
  };
  return { stubApp, routes };
}

function registerAndGetStreamHandler(emitter: RunEventEmitter) {
  const { stubApp, routes } = buildStubApp();

  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn() };
  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  registerApiRoutes(
    stubApp as unknown as FastifyInstance,
    mockOrchestrator as never,
    emitter,
    mockProcessRunner as never,
  );

  const handler = routes.get("GET /api/events/stream");
  if (!handler) throw new Error("stream route not registered");
  return handler;
}

function makeRawResponse() {
  const raw = new EventEmitter() as EventEmitter & {
    writeHead: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
  };
  raw.writeHead = vi.fn();
  raw.write = vi.fn().mockReturnValue(true);
  return raw;
}

describe("GET /api/events/stream", () => {
  let emitter: RunEventEmitter;

  beforeEach(() => {
    emitter = new RunEventEmitter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes SSE headers and an initial keep-alive comment", () => {
    const handler = registerAndGetStreamHandler(emitter);
    const rawRes = makeRawResponse();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, { raw: rawRes });

    expect(rawRes.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(rawRes.write).toHaveBeenCalledWith(":\n\n");
  });

  it("subscribes to the emitter's dashboard event and forwards emitted events as SSE data", () => {
    const handler = registerAndGetStreamHandler(emitter);
    const rawRes = makeRawResponse();
    const rawReq = new EventEmitter();

    expect(emitter.listenerCount("dashboard")).toBe(0);
    handler({ raw: rawReq }, { raw: rawRes });
    expect(emitter.listenerCount("dashboard")).toBe(1);

    emitter.emitStateChanged("run-1", "Todo", "Planning");

    const dataWrites = rawRes.write.mock.calls
      .map((c) => c[0] as string)
      .filter((c) => c.startsWith("data: "));
    expect(dataWrites).toHaveLength(1);
    const parsed = JSON.parse(dataWrites[0].slice("data: ".length).trim());
    expect(parsed).toMatchObject({ type: "run:state-changed", runId: "run-1", from: "Todo", to: "Planning" });
  });

  it("delivers events to multiple concurrent SSE connections independently", () => {
    const handler = registerAndGetStreamHandler(emitter);
    const rawResA = makeRawResponse();
    const rawReqA = new EventEmitter();
    const rawResB = makeRawResponse();
    const rawReqB = new EventEmitter();

    handler({ raw: rawReqA }, { raw: rawResA });
    handler({ raw: rawReqB }, { raw: rawResB });
    expect(emitter.listenerCount("dashboard")).toBe(2);

    emitter.emitRunCreated("run-9", "LIN-9", "test-repo");

    for (const rawRes of [rawResA, rawResB]) {
      const dataWrites = rawRes.write.mock.calls
        .map((c: unknown[]) => c[0] as string)
        .filter((c: string) => c.startsWith("data: "));
      expect(dataWrites).toHaveLength(1);
    }

    // Closing connection A stops it from receiving further events, but B keeps receiving them.
    rawReqA.emit("close");
    expect(emitter.listenerCount("dashboard")).toBe(1);

    emitter.emitRunCreated("run-10", "LIN-10", "test-repo");

    const dataWritesA = rawResA.write.mock.calls
      .map((c: unknown[]) => c[0] as string)
      .filter((c: string) => c.startsWith("data: "));
    const dataWritesB = rawResB.write.mock.calls
      .map((c: unknown[]) => c[0] as string)
      .filter((c: string) => c.startsWith("data: "));
    expect(dataWritesA).toHaveLength(1); // unchanged
    expect(dataWritesB).toHaveLength(2); // got the second event too
  });

  it("writes a heartbeat comment on the interval and stops after the connection closes", () => {
    vi.useFakeTimers();
    const handler = registerAndGetStreamHandler(emitter);
    const rawRes = makeRawResponse();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, { raw: rawRes });
    const writesAfterInit = rawRes.write.mock.calls.length;

    vi.advanceTimersByTime(15_000);
    expect(rawRes.write.mock.calls.length).toBe(writesAfterInit + 1);
    expect(rawRes.write).toHaveBeenLastCalledWith(":\n\n");

    vi.advanceTimersByTime(15_000);
    expect(rawRes.write.mock.calls.length).toBe(writesAfterInit + 2);

    // Closing the request clears the heartbeat interval and unsubscribes.
    rawReq.emit("close");
    const writesAtClose = rawRes.write.mock.calls.length;
    expect(emitter.listenerCount("dashboard")).toBe(0);

    vi.advanceTimersByTime(60_000);
    expect(rawRes.write.mock.calls.length).toBe(writesAtClose);
  });

  it("removes only the closed connection's listener, leaving the emitter free of leaks after all clients disconnect", () => {
    const handler = registerAndGetStreamHandler(emitter);
    const rawRes = makeRawResponse();
    const rawReq = new EventEmitter();

    handler({ raw: rawReq }, { raw: rawRes });
    expect(emitter.listenerCount("dashboard")).toBe(1);

    rawReq.emit("close");

    expect(emitter.listenerCount("dashboard")).toBe(0);

    // Further emits after close must not throw and must not reach the closed response.
    expect(() => emitter.emitChatReply("run-1", "hello", 10)).not.toThrow();
  });
});
