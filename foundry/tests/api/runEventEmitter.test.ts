import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  let emitter: RunEventEmitter;

  beforeEach(() => {
    emitter = new RunEventEmitter();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T10:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("emitStateChanged publishes a run:state-changed dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitStateChanged("run-1", "Planning", "Implementing");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "Implementing",
      timestamp: "2026-01-15T10:00:00.000Z",
    } satisfies DashboardEvent);
  });

  it("emitArtifactCreated publishes a run:artifact-created dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitArtifactCreated("run-1", "Plan", 3);

    expect(listener).toHaveBeenCalledWith({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 3,
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("emitRunCreated publishes a run:created dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitRunCreated("run-1", "LIN-1", "test-repo");

    expect(listener).toHaveBeenCalledWith({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "test-repo",
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("emitProcessStarted publishes a process:started dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessStarted("run-1", "proc-1", "plan", "mock", "echo hi");

    expect(listener).toHaveBeenCalledWith({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "plan",
      runtime: "mock",
      command: "echo hi",
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("emitProcessOutput publishes a process:output dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessOutput("run-1", "proc-1", "some output chunk");

    expect(listener).toHaveBeenCalledWith({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "some output chunk",
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("emitProcessCompleted publishes a process:completed dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessCompleted("run-1", "proc-1", "plan", "mock", 0, 1234);

    expect(listener).toHaveBeenCalledWith({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "plan",
      runtime: "mock",
      exitCode: 0,
      durationMs: 1234,
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("emitQuestionsAnswered publishes a run:questions-answered dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitQuestionsAnswered("run-1", 2);

    expect(listener).toHaveBeenCalledWith({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 2,
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("emitChatReply publishes a run:chat-reply dashboard event", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitChatReply("run-1", "Here is the answer", 500);

    expect(listener).toHaveBeenCalledWith({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "Here is the answer",
      durationMs: 500,
      timestamp: "2026-01-15T10:00:00.000Z",
    });
  });

  it("delivers events to multiple subscribers", () => {
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    emitter.on("dashboard", listenerA);
    emitter.on("dashboard", listenerB);

    emitter.emitRunCreated("run-1", "LIN-1", "test-repo");

    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);
  });

  it("stops delivering events to a listener after it unsubscribes via off()", () => {
    const listener = vi.fn();
    emitter.on("dashboard", listener);
    emitter.emitRunCreated("run-1", "LIN-1", "test-repo");
    expect(listener).toHaveBeenCalledTimes(1);

    emitter.off("dashboard", listener);
    emitter.emitRunCreated("run-2", "LIN-2", "test-repo");

    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does not throw when emitting with no subscribers", () => {
    expect(() => emitter.emitRunCreated("run-1", "LIN-1", "test-repo")).not.toThrow();
  });
});
