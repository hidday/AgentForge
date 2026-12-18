import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import type { DashboardEvent } from "../../src/api/runEventEmitter.js";

type StreamHandler = (request: FastifyRequest, reply: FastifyReply) => void;

function captureStreamHandler(emitter: { on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn> }) {
  const app = Fastify({ logger: false });
  let streamHandler: StreamHandler | undefined;
  const originalGet = app.get.bind(app);
  app.get = ((path: string, handler: StreamHandler) => {
    if (path === "/api/events/stream") streamHandler = handler;
    return originalGet(path as never, handler as never);
  }) as FastifyInstance["get"];

  const mockRunRepo = { findAll: vi.fn(), findById: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn() };
  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };
  const mockProcessRunner = { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() };

  registerApiRoutes(app, mockOrchestrator as never, emitter as never, mockProcessRunner as never);

  if (!streamHandler) throw new Error("stream handler was not registered");
  return streamHandler;
}

describe("GET /api/events/stream", () => {
  let emitter: { on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    emitter = { on: vi.fn(), off: vi.fn() };
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function fakeReplyAndRequest() {
    const rawRequestHandlers = new Map<string, () => void>();
    const request = {
      raw: {
        on: vi.fn((event: string, handler: () => void) => {
          rawRequestHandlers.set(event, handler);
        }),
      },
    } as unknown as FastifyRequest;
    const reply = {
      raw: {
        writeHead: vi.fn(),
        write: vi.fn(),
      },
    } as unknown as FastifyReply;
    return { request, reply, rawRequestHandlers };
  }

  it("sets SSE headers and writes an initial comment", () => {
    const handler = captureStreamHandler(emitter);
    const { request, reply } = fakeReplyAndRequest();

    handler(request, reply);

    expect(reply.raw.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(reply.raw.write).toHaveBeenCalledWith(":\n\n");
  });

  it("subscribes to the dashboard emitter and forwards events as SSE data frames", () => {
    const handler = captureStreamHandler(emitter);
    const { request, reply } = fakeReplyAndRequest();

    handler(request, reply);

    expect(emitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));
    const dashboardHandler = emitter.on.mock.calls[0][1] as (event: DashboardEvent) => void;

    const event: DashboardEvent = {
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "org/repo",
      timestamp: "2026-01-01T00:00:00.000Z",
    };
    dashboardHandler(event);

    expect(reply.raw.write).toHaveBeenCalledWith(`data: ${JSON.stringify(event)}\n\n`);
  });

  it("writes a heartbeat comment every 15 seconds", () => {
    const handler = captureStreamHandler(emitter);
    const { request, reply } = fakeReplyAndRequest();

    handler(request, reply);
    const writeCallsBefore = (reply.raw.write as ReturnType<typeof vi.fn>).mock.calls.length;

    vi.advanceTimersByTime(15_000);
    expect((reply.raw.write as ReturnType<typeof vi.fn>).mock.calls.length).toBe(writeCallsBefore + 1);
    expect(reply.raw.write).toHaveBeenLastCalledWith(":\n\n");

    vi.advanceTimersByTime(15_000);
    expect((reply.raw.write as ReturnType<typeof vi.fn>).mock.calls.length).toBe(writeCallsBefore + 2);
  });

  it("stops the heartbeat and unsubscribes when the client connection closes", () => {
    const handler = captureStreamHandler(emitter);
    const { request, reply, rawRequestHandlers } = fakeReplyAndRequest();

    handler(request, reply);
    const dashboardHandler = emitter.on.mock.calls[0][1];

    const closeHandler = rawRequestHandlers.get("close");
    expect(closeHandler).toBeInstanceOf(Function);
    closeHandler?.();

    expect(emitter.off).toHaveBeenCalledWith("dashboard", dashboardHandler);

    const writeCallsAfterClose = (reply.raw.write as ReturnType<typeof vi.fn>).mock.calls.length;
    vi.advanceTimersByTime(60_000);
    expect((reply.raw.write as ReturnType<typeof vi.fn>).mock.calls.length).toBe(writeCallsAfterClose);
  });
});
