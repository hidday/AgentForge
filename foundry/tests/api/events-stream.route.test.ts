import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunEventEmitter } from "../../src/api/runEventEmitter.js";

type RouteHandler = (request: unknown, reply: unknown) => unknown;

function buildFakeApp() {
  const routes: Record<string, RouteHandler> = {};
  const log = { error: vi.fn(), warn: vi.fn(), info: vi.fn() };
  const app = {
    get: (path: string, handler: RouteHandler) => {
      routes[`GET ${path}`] = handler;
    },
    post: (path: string, handler: RouteHandler) => {
      routes[`POST ${path}`] = handler;
    },
    log,
  };
  return { app, routes };
}

function buildOrchestrator() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn(), create: vi.fn() };
  return {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    answerQuestions: vi.fn(),
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveHumanReview: vi.fn(),
    handleCommand: vi.fn(),
    runPlanRevision: vi.fn(),
    runPlanReview: vi.fn(),
    runExecution: vi.fn(),
    runReview: vi.fn(),
    runRemediation: vi.fn(),
  };
}

function buildStreamHandler() {
  const { app, routes } = buildFakeApp();
  const emitter = new RunEventEmitter();
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  registerApiRoutes(
    app as never,
    buildOrchestrator() as never,
    emitter,
    mockProcessRunner as never,
  );

  const handler = routes["GET /api/events/stream"];
  if (!handler) throw new Error("stream route was not registered");

  const writeHead = vi.fn();
  const write = vi.fn();
  const reply = { raw: { writeHead, write } };
  const requestRaw = new EventEmitter();
  const request = { raw: requestRaw };

  return { handler, reply, request, requestRaw, writeHead, write, emitter };
}

describe("GET /api/events/stream", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes SSE headers and an initial keep-alive comment", () => {
    const { handler, reply, request, writeHead, write } = buildStreamHandler();

    handler(request, reply);

    expect(writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    expect(write).toHaveBeenCalledWith(":\n\n");
  });

  it("streams dashboard events emitted after the client connects", () => {
    const { handler, reply, request, write, emitter } = buildStreamHandler();

    handler(request, reply);
    write.mockClear();

    emitter.emitRunCreated("run-1", "LIN-1", "test/repo");

    expect(write).toHaveBeenCalledTimes(1);
    const payload = write.mock.calls[0][0] as string;
    expect(payload.startsWith("data: ")).toBe(true);
    expect(payload.endsWith("\n\n")).toBe(true);
    const parsed = JSON.parse(payload.slice("data: ".length, -2)) as Record<string, unknown>;
    expect(parsed).toMatchObject({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "test/repo",
    });
  });

  it("sends a heartbeat comment every 15 seconds", () => {
    const { handler, reply, request, write } = buildStreamHandler();

    handler(request, reply);
    write.mockClear();

    vi.advanceTimersByTime(15_000);
    expect(write).toHaveBeenCalledWith(":\n\n");

    write.mockClear();
    vi.advanceTimersByTime(15_000);
    expect(write).toHaveBeenCalledWith(":\n\n");
  });

  it("stops the heartbeat and detaches the listener once the client disconnects", () => {
    const { handler, reply, request, requestRaw, write, emitter } = buildStreamHandler();

    handler(request, reply);
    expect(emitter.listenerCount("dashboard")).toBe(1);

    requestRaw.emit("close");
    expect(emitter.listenerCount("dashboard")).toBe(0);

    write.mockClear();
    vi.advanceTimersByTime(30_000);
    emitter.emitRunCreated("run-1", "LIN-1", "test/repo");

    expect(write).not.toHaveBeenCalled();
  });

  it("supports multiple independently-connected clients", () => {
    const { app, routes } = buildFakeApp();
    const emitter = new RunEventEmitter();
    const mockProcessRunner = {
      getActiveProcesses: vi.fn().mockReturnValue([]),
      getProcessOutput: vi.fn().mockReturnValue(null),
    };
    registerApiRoutes(app as never, buildOrchestrator() as never, emitter, mockProcessRunner as never);
    const handler = routes["GET /api/events/stream"];
    if (!handler) throw new Error("stream route was not registered");

    const writeA = vi.fn();
    const writeB = vi.fn();
    const requestRawA = new EventEmitter();
    const requestRawB = new EventEmitter();

    handler({ raw: requestRawA }, { raw: { writeHead: vi.fn(), write: writeA } });
    handler({ raw: requestRawB }, { raw: { writeHead: vi.fn(), write: writeB } });
    writeA.mockClear();
    writeB.mockClear();

    expect(emitter.listenerCount("dashboard")).toBe(2);

    emitter.emitChatReply("run-1", "hi", 10);
    expect(writeA).toHaveBeenCalledTimes(1);
    expect(writeB).toHaveBeenCalledTimes(1);

    requestRawA.emit("close");
    writeA.mockClear();
    writeB.mockClear();

    emitter.emitChatReply("run-1", "second", 20);
    expect(writeA).not.toHaveBeenCalled();
    expect(writeB).toHaveBeenCalledTimes(1);
  });
});
