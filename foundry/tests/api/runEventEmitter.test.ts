import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  let emitter: RunEventEmitter;

  beforeEach(() => {
    emitter = new RunEventEmitter();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is an instance of Node's EventEmitter", () => {
    expect(emitter.on).toBeInstanceOf(Function);
    expect(emitter.off).toBeInstanceOf(Function);
    expect(emitter.emit).toBeInstanceOf(Function);
  });

  describe("emitStateChanged", () => {
    it("emits a run:state-changed dashboard event with the given fields and an ISO timestamp", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitStateChanged("run-1", "Todo", "Planning");

      expect(listener).toHaveBeenCalledOnce();
      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "run:state-changed",
        runId: "run-1",
        from: "Todo",
        to: "Planning",
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("emitArtifactCreated", () => {
    it("emits a run:artifact-created dashboard event", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitArtifactCreated("run-1", "Plan", 3);

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "run:artifact-created",
        runId: "run-1",
        artifactType: "Plan",
        version: 3,
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("emitRunCreated", () => {
    it("emits a run:created dashboard event", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "run:created",
        runId: "run-1",
        issueId: "LIN-1",
        repo: "org/repo",
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("emitProcessStarted", () => {
    it("emits a process:started dashboard event", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitProcessStarted("run-1", "proc-1", "implementing", "claude-code", "npm test");

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "process:started",
        runId: "run-1",
        processId: "proc-1",
        stage: "implementing",
        runtime: "claude-code",
        command: "npm test",
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("emitProcessOutput", () => {
    it("emits a process:output dashboard event with the output chunk", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitProcessOutput("run-1", "proc-1", "some stdout chunk");

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "process:output",
        runId: "run-1",
        processId: "proc-1",
        chunk: "some stdout chunk",
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("emitProcessCompleted", () => {
    it("emits a process:completed dashboard event including exit code and duration", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitProcessCompleted("run-1", "proc-1", "implementing", "claude-code", 0, 4321);

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "process:completed",
        runId: "run-1",
        processId: "proc-1",
        stage: "implementing",
        runtime: "claude-code",
        exitCode: 0,
        durationMs: 4321,
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });

    it("preserves a non-zero exit code (failure path)", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitProcessCompleted("run-1", "proc-1", "implementing", "claude-code", 1, 999);

      const event = listener.mock.calls[0][0] as DashboardEvent & { exitCode: number };
      expect(event.exitCode).toBe(1);
    });
  });

  describe("emitQuestionsAnswered", () => {
    it("emits a run:questions-answered dashboard event with the question count", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitQuestionsAnswered("run-1", 2);

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "run:questions-answered",
        runId: "run-1",
        questionCount: 2,
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("emitChatReply", () => {
    it("emits a run:chat-reply dashboard event with reply text and duration", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);

      emitter.emitChatReply("run-1", "Here is the answer", 850);

      const event = listener.mock.calls[0][0] as DashboardEvent;
      expect(event).toEqual({
        type: "run:chat-reply",
        runId: "run-1",
        reply: "Here is the answer",
        durationMs: 850,
        timestamp: "2026-01-01T00:00:00.000Z",
      });
    });
  });

  describe("multiple subscribers", () => {
    it("delivers the same emitted event to every subscriber", () => {
      const listenerA = vi.fn();
      const listenerB = vi.fn();
      const listenerC = vi.fn();
      emitter.on("dashboard", listenerA);
      emitter.on("dashboard", listenerB);
      emitter.on("dashboard", listenerC);

      emitter.emitStateChanged("run-1", "Planning", "AwaitingPlanApproval");

      expect(listenerA).toHaveBeenCalledOnce();
      expect(listenerB).toHaveBeenCalledOnce();
      expect(listenerC).toHaveBeenCalledOnce();
      // All subscribers must receive the exact same event payload.
      expect(listenerA.mock.calls[0][0]).toEqual(listenerB.mock.calls[0][0]);
      expect(listenerB.mock.calls[0][0]).toEqual(listenerC.mock.calls[0][0]);
    });
  });

  describe("unsubscribe", () => {
    it("stops delivering events to a listener removed with off()", () => {
      const listener = vi.fn();
      emitter.on("dashboard", listener);
      emitter.emitRunCreated("run-1", "LIN-1", "repo");
      expect(listener).toHaveBeenCalledOnce();

      emitter.off("dashboard", listener);
      emitter.emitRunCreated("run-2", "LIN-2", "repo");

      // Still only the one call from before off() was invoked.
      expect(listener).toHaveBeenCalledOnce();
    });

    it("leaves other, still-subscribed listeners unaffected when one unsubscribes", () => {
      const listenerA = vi.fn();
      const listenerB = vi.fn();
      emitter.on("dashboard", listenerA);
      emitter.on("dashboard", listenerB);

      emitter.off("dashboard", listenerA);
      emitter.emitChatReply("run-1", "reply", 1);

      expect(listenerA).not.toHaveBeenCalled();
      expect(listenerB).toHaveBeenCalledOnce();
    });
  });

  describe("no subscribers", () => {
    it("does not throw when an event is emitted with zero listeners", () => {
      expect(() => emitter.emitStateChanged("run-1", "Todo", "Planning")).not.toThrow();
      expect(emitter.listenerCount("dashboard")).toBe(0);
    });
  });

  describe("event ordering and independence", () => {
    it("fires listeners once per emit, in emission order, without replaying past events to a late subscriber", () => {
      const early = vi.fn();
      emitter.on("dashboard", early);
      emitter.emitRunCreated("run-1", "LIN-1", "repo");

      // A subscriber added after the first event must not receive it (no buffering/replay).
      const late = vi.fn();
      emitter.on("dashboard", late);
      emitter.emitRunCreated("run-2", "LIN-2", "repo");

      expect(early).toHaveBeenCalledTimes(2);
      expect(late).toHaveBeenCalledTimes(1);
      expect((late.mock.calls[0][0] as DashboardEvent & { runId: string }).runId).toBe("run-2");
    });
  });
});
