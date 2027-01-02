import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunEventEmitter } from "../../src/api/runEventEmitter.js";

/**
 * registerApiRoutes registers routes by calling app.get(path, handler) /
 * app.post(path, handler) directly on the Fastify instance; the
 * /api/events/stream handler itself writes straight to reply.raw and never
 * resolves the request (it stays open as an SSE stream with a heartbeat
 * interval), so a real Fastify `inject()` call would hang waiting for the
 * response to finish. We capture the registered handler from a minimal fake
 * app and drive it directly with fake request/reply doubles instead.
 */
function makeFakeApp() {
  const routes = new Map<string, (request: unknown, reply: unknown) => unknown>();
  return {
    get(path: string, handler: (request: unknown, reply: unknown) => unknown) {
      routes.set(`GET ${path}`, handler);
    },
    post(path: string, handler: (request: unknown, reply: unknown) => unknown) {
      routes.set(`POST ${path}`, handler);
    },
    routes,
  };
}

function makeOrchestratorStub() {
  return {
    getRunRepo: () => ({}),
    getArtifactRepo: () => ({}),
    getEventRepo: () => ({}),
  };
}

function makeProcessRunnerStub() {
  return { getActiveProcesses: vi.fn(() => []), getProcessOutput: vi.fn(() => null) };
}

describe("GET /api/events/stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes SSE headers, an initial comment, forwards dashboard events, heartbeats, and cleans up on close", () => {
    const fakeApp = makeFakeApp();
    const emitter = new RunEventEmitter();

    registerApiRoutes(
      fakeApp as never,
      makeOrchestratorStub() as never,
      emitter,
      makeProcessRunnerStub() as never,
    );

    const handler = fakeApp.routes.get("GET /api/events/stream");
    expect(handler).toBeDefined();

    const writes: string[] = [];
    const closeListeners: Array<() => void> = [];
    const request = {
      raw: {
        on: (event: string, cb: () => void) => {
          if (event === "close") closeListeners.push(cb);
        },
      },
    };
    const reply = {
      raw: {
        writeHead: vi.fn(),
        write: vi.fn((chunk: string) => {
          writes.push(chunk);
        }),
      },
    };

    handler!(request, reply);

    expect(reply.raw.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(writes).toEqual([":\n\n"]);

    expect(emitter.listenerCount("dashboard")).toBe(1);
    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");
    expect(writes).toHaveLength(2);
    expect(writes[1]).toContain('"type":"run:created"');
    expect(writes[1]).toContain('"runId":"run-1"');

    vi.advanceTimersByTime(15_000);
    expect(writes).toHaveLength(3);
    expect(writes[2]).toBe(":\n\n");

    expect(closeListeners).toHaveLength(1);
    closeListeners[0]();

    expect(emitter.listenerCount("dashboard")).toBe(0);

    const writesBeforeTick = writes.length;
    vi.advanceTimersByTime(30_000);
    expect(writes).toHaveLength(writesBeforeTick);

    emitter.emitRunCreated("run-2", "LIN-2", "acme/repo");
    expect(writes).toHaveLength(writesBeforeTick);
  });
});
