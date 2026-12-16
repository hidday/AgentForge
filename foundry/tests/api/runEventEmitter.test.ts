import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  const FIXED_NOW = new Date("2026-01-15T10:00:00.000Z");

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function captureDashboardEvents(emitter: RunEventEmitter): DashboardEvent[] {
    const events: DashboardEvent[] = [];
    emitter.on("dashboard", (e: DashboardEvent) => events.push(e));
    return events;
  }

  it("emitStateChanged emits a run:state-changed event with from/to/timestamp", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitStateChanged("run-1", "Planning", "AwaitingPlanApproval");

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "AwaitingPlanApproval",
      timestamp: FIXED_NOW.toISOString(),
    });
  });

  it("emitArtifactCreated emits a run:artifact-created event", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(events).toEqual([
      {
        type: "run:artifact-created",
        runId: "run-1",
        artifactType: "Plan",
        version: 2,
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("emitRunCreated emits a run:created event", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitRunCreated("run-1", "LIN-99", "org/repo");

    expect(events).toEqual([
      {
        type: "run:created",
        runId: "run-1",
        issueId: "LIN-99",
        repo: "org/repo",
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("emitProcessStarted emits a process:started event with all fields", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitProcessStarted("run-1", "proc-1", "planner", "claude-code", "claude --model x");

    expect(events).toEqual([
      {
        type: "process:started",
        runId: "run-1",
        processId: "proc-1",
        stage: "planner",
        runtime: "claude-code",
        command: "claude --model x",
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("emitProcessOutput emits a process:output event with the chunk", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitProcessOutput("run-1", "proc-1", "some output chunk");

    expect(events).toEqual([
      {
        type: "process:output",
        runId: "run-1",
        processId: "proc-1",
        chunk: "some output chunk",
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("emitProcessCompleted emits a process:completed event with exitCode and durationMs", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "planner", "claude-code", 0, 1234);

    expect(events).toEqual([
      {
        type: "process:completed",
        runId: "run-1",
        processId: "proc-1",
        stage: "planner",
        runtime: "claude-code",
        exitCode: 0,
        durationMs: 1234,
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("emitProcessCompleted supports a non-zero exit code (failure path)", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitProcessCompleted("run-1", "proc-1", "executor", "codex", 1, 500);

    expect((events[0] as { exitCode: number }).exitCode).toBe(1);
  });

  it("emitQuestionsAnswered emits a run:questions-answered event", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitQuestionsAnswered("run-1", 3);

    expect(events).toEqual([
      {
        type: "run:questions-answered",
        runId: "run-1",
        questionCount: 3,
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("emitQuestionsAnswered supports a zero questionCount boundary", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitQuestionsAnswered("run-1", 0);

    expect((events[0] as { questionCount: number }).questionCount).toBe(0);
  });

  it("emitChatReply emits a run:chat-reply event with reply text and durationMs", () => {
    const emitter = new RunEventEmitter();
    const events = captureDashboardEvents(emitter);

    emitter.emitChatReply("run-1", "Here is the answer.", 250);

    expect(events).toEqual([
      {
        type: "run:chat-reply",
        runId: "run-1",
        reply: "Here is the answer.",
        durationMs: 250,
        timestamp: FIXED_NOW.toISOString(),
      },
    ]);
  });

  it("delivers events to multiple listeners registered on the 'dashboard' channel", () => {
    const emitter = new RunEventEmitter();
    const listenerA: DashboardEvent[] = [];
    const listenerB: DashboardEvent[] = [];
    emitter.on("dashboard", (e: DashboardEvent) => listenerA.push(e));
    emitter.on("dashboard", (e: DashboardEvent) => listenerB.push(e));

    emitter.emitRunCreated("run-1", "LIN-1", "repo");

    expect(listenerA).toHaveLength(1);
    expect(listenerB).toHaveLength(1);
  });

  it("stops delivering events to a listener removed with off()", () => {
    const emitter = new RunEventEmitter();
    const received: DashboardEvent[] = [];
    const handler = (e: DashboardEvent) => received.push(e);
    emitter.on("dashboard", handler);
    emitter.off("dashboard", handler);

    emitter.emitRunCreated("run-1", "LIN-1", "repo");

    expect(received).toHaveLength(0);
  });

  it("does not throw and emits nothing meaningful when there are no listeners", () => {
    const emitter = new RunEventEmitter();
    expect(() => emitter.emitStateChanged("run-1", "Todo", "Planning")).not.toThrow();
  });
});
