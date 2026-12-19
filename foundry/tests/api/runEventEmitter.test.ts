import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  let emitter: RunEventEmitter;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    emitter = new RunEventEmitter();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not throw when emitting with zero listeners attached", () => {
    expect(() => emitter.emitRunCreated("run-1", "LIN-1", "test/repo")).not.toThrow();
    expect(() => emitter.emitStateChanged("run-1", "Todo", "Planning")).not.toThrow();
  });

  it("delivers emitted events to a subscribed listener and stops after unsubscribing", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitRunCreated("run-1", "LIN-1", "test/repo");
    expect(handler).toHaveBeenCalledTimes(1);

    emitter.off("dashboard", handler);
    emitter.emitRunCreated("run-2", "LIN-2", "test/repo2");
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("delivers every emitted event to each of multiple listeners", () => {
    const handlerA = vi.fn();
    const handlerB = vi.fn();
    emitter.on("dashboard", handlerA);
    emitter.on("dashboard", handlerB);

    emitter.emitQuestionsAnswered("run-1", 3);

    expect(handlerA).toHaveBeenCalledTimes(1);
    expect(handlerB).toHaveBeenCalledTimes(1);
    expect(handlerA.mock.calls[0][0]).toEqual(handlerB.mock.calls[0][0]);
  });

  it("emitStateChanged constructs a run:state-changed event with from/to and an ISO timestamp", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitStateChanged("run-1", "Planning", "AwaitingPlanApproval");

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toEqual({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "AwaitingPlanApproval",
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitArtifactCreated constructs a run:artifact-created event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(handler.mock.calls[0][0]).toEqual({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 2,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitRunCreated constructs a run:created event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitRunCreated("run-1", "LIN-1", "test/repo");

    expect(handler.mock.calls[0][0]).toEqual({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "test/repo",
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitProcessStarted constructs a process:started event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitProcessStarted("run-1", "proc-1", "implementing", "claude-code", "claude-code run");

    expect(handler.mock.calls[0][0]).toEqual({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "implementing",
      runtime: "claude-code",
      command: "claude-code run",
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitProcessOutput constructs a process:output event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitProcessOutput("run-1", "proc-1", "some output chunk");

    expect(handler.mock.calls[0][0]).toEqual({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "some output chunk",
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitProcessCompleted constructs a process:completed event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitProcessCompleted("run-1", "proc-1", "implementing", "claude-code", 0, 4200);

    expect(handler.mock.calls[0][0]).toEqual({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "implementing",
      runtime: "claude-code",
      exitCode: 0,
      durationMs: 4200,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitQuestionsAnswered constructs a run:questions-answered event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitQuestionsAnswered("run-1", 5);

    expect(handler.mock.calls[0][0]).toEqual({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 5,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("emitChatReply constructs a run:chat-reply event", () => {
    const handler = vi.fn();
    emitter.on("dashboard", handler);

    emitter.emitChatReply("run-1", "Here's the answer", 850);

    expect(handler.mock.calls[0][0]).toEqual({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "Here's the answer",
      durationMs: 850,
      timestamp: "2026-01-01T00:00:00.000Z",
    });
  });

  it("is a real Node EventEmitter instance usable directly (no mocking required)", () => {
    expect(emitter.listenerCount("dashboard")).toBe(0);
    const handler = vi.fn();
    emitter.on("dashboard", handler);
    expect(emitter.listenerCount("dashboard")).toBe(1);
  });
});
