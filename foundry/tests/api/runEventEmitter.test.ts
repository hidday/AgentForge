import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  it("emits a run:state-changed dashboard event with the correct shape", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitStateChanged("run-1", "Todo", "Planning");

    expect(listener).toHaveBeenCalledOnce();
    const event = listener.mock.calls[0][0] as DashboardEvent;
    expect(event.type).toBe("run:state-changed");
    expect(event).toMatchObject({ runId: "run-1", from: "Todo", to: "Planning" });
    expect(typeof (event as { timestamp: string }).timestamp).toBe("string");
  });

  it("emits a run:artifact-created dashboard event", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 2,
    });
  });

  it("emits a run:created dashboard event", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "org/repo",
    });
  });

  it("emits a process:started dashboard event", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessStarted("run-1", "proc-1", "planning", "claude-code", "claude plan");

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "planning",
      runtime: "claude-code",
      command: "claude plan",
    });
  });

  it("emits a process:output dashboard event", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessOutput("run-1", "proc-1", "some output chunk");

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "some output chunk",
    });
  });

  it("emits a process:completed dashboard event with exit code and duration", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessCompleted("run-1", "proc-1", "implementing", "codex", 1, 4321);

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "implementing",
      runtime: "codex",
      exitCode: 1,
      durationMs: 4321,
    });
  });

  it("emits a run:questions-answered dashboard event", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitQuestionsAnswered("run-1", 3);

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 3,
    });
  });

  it("emits a run:chat-reply dashboard event", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitChatReply("run-1", "here is the answer", 777);

    expect(listener.mock.calls[0][0]).toMatchObject({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "here is the answer",
      durationMs: 777,
    });
  });

  it("does not throw when emitting with no listeners attached", () => {
    const emitter = new RunEventEmitter();
    expect(() => emitter.emitStateChanged("run-1", "Todo", "Done")).not.toThrow();
  });

  it("stops notifying a listener once it has been removed via off", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);
    emitter.off("dashboard", listener);

    emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies multiple listeners for the same event", () => {
    const emitter = new RunEventEmitter();
    const first = vi.fn();
    const second = vi.fn();
    emitter.on("dashboard", first);
    emitter.on("dashboard", second);

    emitter.emitQuestionsAnswered("run-1", 1);

    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });
});
