import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";

type RouteHandler = (
  request: { raw: EventEmitter },
  reply: { raw: { writeHead: (...args: unknown[]) => void; write: (chunk: string) => boolean } },
) => void;

async function captureStreamHandler(mockEmitter: { on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn> }) {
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

  const app = Fastify({ logger: false });
  let handler: RouteHandler | undefined;
  app.addHook("onRoute", (routeOptions) => {
    if (routeOptions.url === "/api/events/stream" && routeOptions.method === "GET") {
      handler = routeOptions.handler as RouteHandler;
    }
  });

  registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never);
  await app.ready();

  if (!handler) throw new Error("SSE route handler was not registered");
  return handler;
}

describe("GET /api/events/stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes SSE headers and an initial comment, then subscribes to dashboard events", async () => {
    const mockEmitter = { on: vi.fn(), off: vi.fn() };
    const handler = await captureStreamHandler(mockEmitter);

    const rawReq = new EventEmitter();
    const writeHead = vi.fn();
    const writes: string[] = [];
    const write = vi.fn((chunk: string) => {
      writes.push(chunk);
      return true;
    });

    handler({ raw: rawReq }, { raw: { writeHead, write } });

    expect(writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(writes[0]).toBe(":\n\n");
    expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));
  });

  it("forwards dashboard events to the client as SSE data frames", async () => {
    const mockEmitter = { on: vi.fn(), off: vi.fn() };
    const handler = await captureStreamHandler(mockEmitter);

    const rawReq = new EventEmitter();
    const writes: string[] = [];
    const write = vi.fn((chunk: string) => {
      writes.push(chunk);
      return true;
    });

    handler({ raw: rawReq }, { raw: { writeHead: vi.fn(), write } });

    const dashboardHandler = mockEmitter.on.mock.calls[0]![1] as (event: unknown) => void;
    const event = { type: "run:created", runId: "run-1", issueId: "LIN-1", repo: "repo", timestamp: "now" };
    dashboardHandler(event);

    expect(writes).toContain(`data: ${JSON.stringify(event)}\n\n`);
  });

  it("sends a heartbeat comment every 15 seconds", async () => {
    const mockEmitter = { on: vi.fn(), off: vi.fn() };
    const handler = await captureStreamHandler(mockEmitter);

    const rawReq = new EventEmitter();
    const writes: string[] = [];
    const write = vi.fn((chunk: string) => {
      writes.push(chunk);
      return true;
    });

    handler({ raw: rawReq }, { raw: { writeHead: vi.fn(), write } });
    const writesAfterInitial = writes.length;

    vi.advanceTimersByTime(15_000);
    expect(writes.length).toBe(writesAfterInitial + 1);
    expect(writes.at(-1)).toBe(":\n\n");

    vi.advanceTimersByTime(15_000);
    expect(writes.length).toBe(writesAfterInitial + 2);
  });

  it("unsubscribes and clears the heartbeat when the client disconnects", async () => {
    const mockEmitter = { on: vi.fn(), off: vi.fn() };
    const handler = await captureStreamHandler(mockEmitter);

    const rawReq = new EventEmitter();
    const writes: string[] = [];
    const write = vi.fn((chunk: string) => {
      writes.push(chunk);
      return true;
    });

    handler({ raw: rawReq }, { raw: { writeHead: vi.fn(), write } });
    const dashboardHandler = mockEmitter.on.mock.calls[0]![1];

    rawReq.emit("close");

    expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", dashboardHandler);

    const writesAfterClose = writes.length;
    vi.advanceTimersByTime(60_000);
    expect(writes.length).toBe(writesAfterClose);
  });
});
