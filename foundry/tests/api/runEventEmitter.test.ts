import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  it("emitStateChanged publishes a run:state-changed event with from/to on the 'dashboard' channel", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitStateChanged("run-1", "Planning", "Implementing");

    expect(listener).toHaveBeenCalledOnce();
    const event = listener.mock.calls[0][0];
    expect(event).toMatchObject({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "Implementing",
    });
    expect(typeof event.timestamp).toBe("string");
    expect(() => new Date(event.timestamp).toISOString()).not.toThrow();
  });

  it("emitArtifactCreated includes artifactType and version", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitArtifactCreated("run-2", "Plan", 3);

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ type: "run:artifact-created", runId: "run-2", artifactType: "Plan", version: 3 }),
    );
  });

  it("emitRunCreated includes issueId and repo", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitRunCreated("run-3", "LIN-1", "org/repo");

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ type: "run:created", runId: "run-3", issueId: "LIN-1", repo: "org/repo" }),
    );
  });

  it("emitProcessStarted includes stage, runtime, and command", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessStarted("run-4", "proc-1", "planner", "codex", "codex exec -");

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "process:started",
        runId: "run-4",
        processId: "proc-1",
        stage: "planner",
        runtime: "codex",
        command: "codex exec -",
      }),
    );
  });

  it("emitProcessOutput includes the output chunk", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessOutput("run-5", "proc-2", "partial stdout chunk");

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:output", runId: "run-5", processId: "proc-2", chunk: "partial stdout chunk" }),
    );
  });

  it("emitProcessCompleted includes exitCode and durationMs", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitProcessCompleted("run-6", "proc-3", "executor", "claude-code", 0, 4200);

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "process:completed",
        runId: "run-6",
        processId: "proc-3",
        stage: "executor",
        runtime: "claude-code",
        exitCode: 0,
        durationMs: 4200,
      }),
    );
  });

  it("emitQuestionsAnswered includes questionCount", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitQuestionsAnswered("run-7", 2);

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ type: "run:questions-answered", runId: "run-7", questionCount: 2 }),
    );
  });

  it("emitChatReply includes reply text and durationMs", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);

    emitter.emitChatReply("run-8", "Here is the answer", 900);

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ type: "run:chat-reply", runId: "run-8", reply: "Here is the answer", durationMs: 900 }),
    );
  });

  it("notifies multiple listeners for the same event", () => {
    const emitter = new RunEventEmitter();
    const first = vi.fn();
    const second = vi.fn();
    emitter.on("dashboard", first);
    emitter.on("dashboard", second);

    emitter.emitRunCreated("run-9", "LIN-9", "org/repo");

    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it("does not throw and does not notify a removed listener", () => {
    const emitter = new RunEventEmitter();
    const listener = vi.fn();
    emitter.on("dashboard", listener);
    emitter.off("dashboard", listener);

    expect(() => emitter.emitRunCreated("run-10", "LIN-10", "org/repo")).not.toThrow();
    expect(listener).not.toHaveBeenCalled();
  });

  it("emitting with no listeners at all does not throw", () => {
    const emitter = new RunEventEmitter();
    expect(() => emitter.emitStateChanged("run-11", "Todo", "Planning")).not.toThrow();
  });
});
