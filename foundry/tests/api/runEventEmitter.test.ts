import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

function captureOne(emitter: RunEventEmitter): DashboardEvent[] {
  const events: DashboardEvent[] = [];
  emitter.on("dashboard", (event: DashboardEvent) => events.push(event));
  return events;
}

describe("RunEventEmitter", () => {
  it("emitStateChanged emits a run:state-changed dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitStateChanged("run-1", "Planning", "PlanReview");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "PlanReview",
    });
    expect(typeof (events[0] as { timestamp: string }).timestamp).toBe("string");
  });

  it("emitArtifactCreated emits a run:artifact-created dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(events[0]).toMatchObject({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 2,
    });
  });

  it("emitRunCreated emits a run:created dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");

    expect(events[0]).toMatchObject({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "acme/repo",
    });
  });

  it("emitProcessStarted emits a process:started dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitProcessStarted("run-1", "proc-1", "planner", "claude-code", "claude");

    expect(events[0]).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "planner",
      runtime: "claude-code",
      command: "claude",
    });
  });

  it("emitProcessOutput emits a process:output dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitProcessOutput("run-1", "proc-1", "some output chunk");

    expect(events[0]).toMatchObject({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "some output chunk",
    });
  });

  it("emitProcessCompleted emits a process:completed dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "planner", "claude-code", 0, 1234);

    expect(events[0]).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "planner",
      runtime: "claude-code",
      exitCode: 0,
      durationMs: 1234,
    });
  });

  it("emitQuestionsAnswered emits a run:questions-answered dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitQuestionsAnswered("run-1", 3);

    expect(events[0]).toMatchObject({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 3,
    });
  });

  it("emitChatReply emits a run:chat-reply dashboard event", () => {
    const emitter = new RunEventEmitter();
    const events = captureOne(emitter);

    emitter.emitChatReply("run-1", "Looks good", 42);

    expect(events[0]).toMatchObject({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "Looks good",
      durationMs: 42,
    });
  });

  it("does not emit anything when there are no listeners registered (no throw)", () => {
    const emitter = new RunEventEmitter();
    expect(() => emitter.emitStateChanged("run-1", "Todo", "Planning")).not.toThrow();
  });

  it("supports multiple listeners on the dashboard channel", () => {
    const emitter = new RunEventEmitter();
    const handlerA = vi.fn();
    const handlerB = vi.fn();
    emitter.on("dashboard", handlerA);
    emitter.on("dashboard", handlerB);

    emitter.emitRunCreated("run-1", "LIN-1", "acme/repo");

    expect(handlerA).toHaveBeenCalledOnce();
    expect(handlerB).toHaveBeenCalledOnce();
  });
});
