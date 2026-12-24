import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

function captureEvent(emitter: RunEventEmitter): () => DashboardEvent {
  let captured: DashboardEvent | undefined;
  emitter.on("dashboard", (event: DashboardEvent) => {
    captured = event;
  });
  return () => {
    if (!captured) throw new Error("no dashboard event was emitted");
    return captured;
  };
}

describe("RunEventEmitter", () => {
  it("emitStateChanged() emits a run:state-changed event with from/to and an ISO timestamp", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitStateChanged("run-1", "Todo", "Planning");

    const event = getEvent();
    expect(event).toMatchObject({ type: "run:state-changed", runId: "run-1", from: "Todo", to: "Planning" });
    expect(new Date((event as { timestamp: string }).timestamp).toISOString()).toBe(
      (event as { timestamp: string }).timestamp,
    );
  });

  it("emitArtifactCreated() emits a run:artifact-created event", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(getEvent()).toMatchObject({ type: "run:artifact-created", runId: "run-1", artifactType: "Plan", version: 2 });
  });

  it("emitRunCreated() emits a run:created event", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

    expect(getEvent()).toMatchObject({ type: "run:created", runId: "run-1", issueId: "LIN-1", repo: "org/repo" });
  });

  it("emitProcessStarted() emits a process:started event", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitProcessStarted("run-1", "proc-1", "executor", "claude-code", "claude");

    expect(getEvent()).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      command: "claude",
    });
  });

  it("emitProcessOutput() emits a process:output event with the output chunk", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitProcessOutput("run-1", "proc-1", "some output");

    expect(getEvent()).toMatchObject({ type: "process:output", runId: "run-1", processId: "proc-1", chunk: "some output" });
  });

  it("emitProcessCompleted() emits a process:completed event with exit code and duration", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "executor", "codex", 0, 1234);

    expect(getEvent()).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "codex",
      exitCode: 0,
      durationMs: 1234,
    });
  });

  it("emitQuestionsAnswered() emits a run:questions-answered event", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitQuestionsAnswered("run-1", 3);

    expect(getEvent()).toMatchObject({ type: "run:questions-answered", runId: "run-1", questionCount: 3 });
  });

  it("emitChatReply() emits a run:chat-reply event", () => {
    const emitter = new RunEventEmitter();
    const getEvent = captureEvent(emitter);

    emitter.emitChatReply("run-1", "here's the answer", 500);

    expect(getEvent()).toMatchObject({ type: "run:chat-reply", runId: "run-1", reply: "here's the answer", durationMs: 500 });
  });

  it("notifies multiple listeners for the same emitted event", () => {
    const emitter = new RunEventEmitter();
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    emitter.on("dashboard", listenerA);
    emitter.on("dashboard", listenerB);

    emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);
  });
});
