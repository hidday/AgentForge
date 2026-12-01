import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

function listen(emitter: RunEventEmitter) {
  const handler = vi.fn();
  emitter.on("dashboard", handler);
  return handler;
}

describe("RunEventEmitter", () => {
  it("emitStateChanged emits a run:state-changed event with from/to/runId", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitStateChanged("run-1", "Planning", "PlanReview");

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "PlanReview",
    });
    expect(typeof (event as { timestamp: string }).timestamp).toBe("string");
    expect(() => new Date((event as { timestamp: string }).timestamp)).not.toThrow();
  });

  it("emitArtifactCreated emits a run:artifact-created event", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitArtifactCreated("run-1", "Plan", 3);

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 3,
    });
  });

  it("emitRunCreated emits a run:created event", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitRunCreated("run-1", "LIN-1", "test-repo");

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "test-repo",
    });
  });

  it("emitProcessStarted emits a process:started event", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitProcessStarted("run-1", "proc-1", "executor", "claude-code", "claude --print");

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      command: "claude --print",
    });
  });

  it("emitProcessOutput emits a process:output event with the chunk", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitProcessOutput("run-1", "proc-1", "some output chunk");

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "some output chunk",
    });
  });

  it("emitProcessCompleted emits a process:completed event with exitCode/durationMs", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "executor", "codex", 0, 1234);

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "codex",
      exitCode: 0,
      durationMs: 1234,
    });
  });

  it("emitProcessCompleted propagates a non-zero exit code (failure path)", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "executor", "codex", 1, 50);

    const event = handler.mock.calls[0]![0] as DashboardEvent & { exitCode: number };
    expect(event.exitCode).toBe(1);
  });

  it("emitQuestionsAnswered emits a run:questions-answered event", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitQuestionsAnswered("run-1", 2);

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 2,
    });
  });

  it("emitChatReply emits a run:chat-reply event with reply text and duration", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);

    emitter.emitChatReply("run-1", "Hello back", 777);

    const event = handler.mock.calls[0]![0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "Hello back",
      durationMs: 777,
    });
  });

  it("does not notify listeners that unsubscribed via off()", () => {
    const emitter = new RunEventEmitter();
    const handler = listen(emitter);
    emitter.off("dashboard", handler);

    emitter.emitChatReply("run-1", "late reply", 1);

    expect(handler).not.toHaveBeenCalled();
  });

  it("notifies multiple independent listeners for the same event", () => {
    const emitter = new RunEventEmitter();
    const handlerA = listen(emitter);
    const handlerB = listen(emitter);

    emitter.emitRunCreated("run-2", "LIN-2", "repo-b");

    expect(handlerA).toHaveBeenCalledTimes(1);
    expect(handlerB).toHaveBeenCalledTimes(1);
  });
});
