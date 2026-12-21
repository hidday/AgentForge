import { describe, it, expect, vi, beforeEach } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  let emitter: RunEventEmitter;
  let handler: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    emitter = new RunEventEmitter();
    handler = vi.fn();
    emitter.on("dashboard", handler);
  });

  it("emitStateChanged emits a run:state-changed event with from/to", () => {
    emitter.emitStateChanged("run-1", "Todo", "Planning");

    expect(handler).toHaveBeenCalledTimes(1);
    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event.type).toBe("run:state-changed");
    expect(event).toMatchObject({ runId: "run-1", from: "Todo", to: "Planning" });
    expect(typeof (event as { timestamp: string }).timestamp).toBe("string");
  });

  it("emitArtifactCreated emits a run:artifact-created event", () => {
    emitter.emitArtifactCreated("run-2", "Plan", 3);

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:artifact-created",
      runId: "run-2",
      artifactType: "Plan",
      version: 3,
    });
  });

  it("emitRunCreated emits a run:created event", () => {
    emitter.emitRunCreated("run-3", "LIN-1", "acme/repo");

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:created",
      runId: "run-3",
      issueId: "LIN-1",
      repo: "acme/repo",
    });
  });

  it("emitProcessStarted emits a process:started event", () => {
    emitter.emitProcessStarted("run-4", "proc-1", "executor", "claude-code", "claude --print");

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "process:started",
      runId: "run-4",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      command: "claude --print",
    });
  });

  it("emitProcessOutput emits a process:output event with the chunk", () => {
    emitter.emitProcessOutput("run-5", "proc-2", "partial output chunk");

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "process:output",
      runId: "run-5",
      processId: "proc-2",
      chunk: "partial output chunk",
    });
  });

  it("emitProcessCompleted emits a process:completed event with exitCode/durationMs", () => {
    emitter.emitProcessCompleted("run-6", "proc-3", "reviewer", "codex", 0, 1500);

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "process:completed",
      runId: "run-6",
      processId: "proc-3",
      stage: "reviewer",
      runtime: "codex",
      exitCode: 0,
      durationMs: 1500,
    });
  });

  it("emitProcessCompleted propagates a non-zero exit code", () => {
    emitter.emitProcessCompleted("run-7", "proc-4", "executor", "cursor", 1, 200);

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({ exitCode: 1 });
  });

  it("emitQuestionsAnswered emits a run:questions-answered event", () => {
    emitter.emitQuestionsAnswered("run-8", 4);

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:questions-answered",
      runId: "run-8",
      questionCount: 4,
    });
  });

  it("emitChatReply emits a run:chat-reply event with reply text and duration", () => {
    emitter.emitChatReply("run-9", "Here is my answer", 850);

    const event = handler.mock.calls[0][0] as DashboardEvent;
    expect(event).toMatchObject({
      type: "run:chat-reply",
      runId: "run-9",
      reply: "Here is my answer",
      durationMs: 850,
    });
  });

  it("delivers events to multiple listeners on the dashboard channel", () => {
    const secondHandler = vi.fn();
    emitter.on("dashboard", secondHandler);

    emitter.emitRunCreated("run-10", "LIN-2", "acme/other");

    expect(handler).toHaveBeenCalledTimes(1);
    expect(secondHandler).toHaveBeenCalledTimes(1);
  });

  it("stops delivering events to a listener after it is removed", () => {
    emitter.off("dashboard", handler);

    emitter.emitRunCreated("run-11", "LIN-3", "acme/third");

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not throw when no listeners are registered", () => {
    const freshEmitter = new RunEventEmitter();
    expect(() => freshEmitter.emitStateChanged("run-12", "Todo", "Planning")).not.toThrow();
  });
});
