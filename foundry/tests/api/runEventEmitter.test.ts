import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

function captureEvents(emitter: RunEventEmitter): DashboardEvent[] {
  const events: DashboardEvent[] = [];
  emitter.on("dashboard", (event: DashboardEvent) => events.push(event));
  return events;
}

describe("RunEventEmitter", () => {
  it("emitStateChanged emits a run:state-changed event with the given from/to states", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitStateChanged("run-1", "Todo", "Planning");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "run:state-changed",
      runId: "run-1",
      from: "Todo",
      to: "Planning",
    });
    expect(typeof events[0].timestamp).toBe("string");
    expect(new Date(events[0].timestamp).toString()).not.toBe("Invalid Date");
  });

  it("emitArtifactCreated emits a run:artifact-created event", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(events[0]).toMatchObject({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 2,
    });
  });

  it("emitRunCreated emits a run:created event", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");

    expect(events[0]).toMatchObject({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "acme/repo",
    });
  });

  it("emitProcessStarted emits a process:started event with stage/runtime/command", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitProcessStarted("run-1", "proc-1", "planning", "claude-code", "claude plan");

    expect(events[0]).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "planning",
      runtime: "claude-code",
      command: "claude plan",
    });
  });

  it("emitProcessOutput emits a process:output event carrying the raw chunk", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitProcessOutput("run-1", "proc-1", "partial output\n");

    expect(events[0]).toMatchObject({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "partial output\n",
    });
  });

  it("emitProcessCompleted emits a process:completed event with exit code and duration", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "execution", "codex", 1, 4321);

    expect(events[0]).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "execution",
      runtime: "codex",
      exitCode: 1,
      durationMs: 4321,
    });
  });

  it("emitQuestionsAnswered emits a run:questions-answered event with the count", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitQuestionsAnswered("run-1", 3);

    expect(events[0]).toMatchObject({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 3,
    });
  });

  it("emitChatReply emits a run:chat-reply event with the reply text and duration", () => {
    const emitter = new RunEventEmitter();
    const events = captureEvents(emitter);

    emitter.emitChatReply("run-1", "Here's the status.", 150);

    expect(events[0]).toMatchObject({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "Here's the status.",
      durationMs: 150,
    });
  });

  it("delivers the same event to every subscribed listener (fan-out for multiple SSE clients)", () => {
    const emitter = new RunEventEmitter();
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    emitter.on("dashboard", listenerA);
    emitter.on("dashboard", listenerB);

    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");

    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);
    expect(listenerA.mock.calls[0][0]).toEqual(listenerB.mock.calls[0][0]);
  });

  it("stops notifying a listener once it has been removed", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);
    emitter.off("dashboard", listener);

    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");

    expect(listener).not.toHaveBeenCalled();
  });

  it("does not emit on unrelated event names", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("other-channel", listener);

    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");

    expect(listener).not.toHaveBeenCalled();
  });
});
