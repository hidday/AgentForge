import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { registerApiRoutes } from "../../src/api/routes.js";

// The SSE handler writes directly to the raw Node response and never calls
// reply.send()/end(), so a real Fastify `app.inject()` round trip would hang
// forever waiting for the response to finish. Instead we register the routes
// against a minimal fake `app` that just records handlers, then invoke the
// "/api/events/stream" handler directly with fully-controlled fake
// request/reply objects.
function buildFakeApp() {
  const routes = new Map<string, (request: unknown, reply: unknown) => unknown>();
  const fakeApp = {
    get: vi.fn((path: string, handler: (request: unknown, reply: unknown) => unknown) => {
      routes.set(`GET ${path}`, handler);
    }),
    post: vi.fn((path: string, handler: (request: unknown, reply: unknown) => unknown) => {
      routes.set(`POST ${path}`, handler);
    }),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  };
  return { fakeApp, routes };
}

function buildMockOrchestratorAndFriends() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn(), findLatestByType: vi.fn(), create: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn(), create: vi.fn() };
  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    getAgentSkillRepo: vi.fn().mockReturnValue(null),
  };
  const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };
  return { mockOrchestrator, mockEmitter, mockProcessRunner };
}

describe("GET /api/events/stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes SSE headers, an initial comment, subscribes to dashboard events, heartbeats, and cleans up on close", () => {
    const { fakeApp, routes } = buildFakeApp();
    const { mockOrchestrator, mockEmitter, mockProcessRunner } = buildMockOrchestratorAndFriends();

    registerApiRoutes(
      fakeApp as never,
      mockOrchestrator as never,
      mockEmitter as never,
      mockProcessRunner as never,
    );

    const handler = routes.get("GET /api/events/stream");
    expect(handler).toBeDefined();

    const requestRaw = new EventEmitter();
    const replyRaw = { writeHead: vi.fn(), write: vi.fn(), end: vi.fn() };
    const reply = { raw: replyRaw };
    const request = { raw: requestRaw };

    handler!(request, reply);

    expect(replyRaw.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(replyRaw.write).toHaveBeenCalledWith(":\n\n");
    expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));

    const registeredHandler = mockEmitter.on.mock.calls[0]![1] as (event: unknown) => void;
    registeredHandler({ type: "run.state_changed", runId: "run-1" });
    expect(replyRaw.write).toHaveBeenCalledWith(
      `data: ${JSON.stringify({ type: "run.state_changed", runId: "run-1" })}\n\n`,
    );

    // Advance past the 15s heartbeat interval.
    const writeCallsBefore = replyRaw.write.mock.calls.length;
    vi.advanceTimersByTime(15_000);
    expect(replyRaw.write.mock.calls.length).toBe(writeCallsBefore + 1);
    expect(replyRaw.write).toHaveBeenLastCalledWith(":\n\n");

    // Closing the underlying connection should stop the heartbeat and unsubscribe.
    requestRaw.emit("close");
    expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", registeredHandler);

    const writeCallsAfterClose = replyRaw.write.mock.calls.length;
    vi.advanceTimersByTime(30_000);
    expect(replyRaw.write.mock.calls.length).toBe(writeCallsAfterClose);
  });
});
