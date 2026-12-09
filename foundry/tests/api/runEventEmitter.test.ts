import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  let emitter: RunEventEmitter;

  beforeEach(() => {
    emitter = new RunEventEmitter();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-03-01T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function collect(): DashboardEvent[] {
    const received: DashboardEvent[] = [];
    emitter.on("dashboard", (event: DashboardEvent) => received.push(event));
    return received;
  }

  it("emitStateChanged emits a run:state-changed event with from/to and timestamp", () => {
    const received = collect();
    emitter.emitStateChanged("run-1", "Planning", "PlanReview");

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "PlanReview",
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitArtifactCreated emits a run:artifact-created event with type and version", () => {
    const received = collect();
    emitter.emitArtifactCreated("run-2", "Plan", 3);

    expect(received[0]).toEqual({
      type: "run:artifact-created",
      runId: "run-2",
      artifactType: "Plan",
      version: 3,
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitRunCreated emits a run:created event with issueId and repo", () => {
    const received = collect();
    emitter.emitRunCreated("run-3", "LIN-9", "org/repo");

    expect(received[0]).toEqual({
      type: "run:created",
      runId: "run-3",
      issueId: "LIN-9",
      repo: "org/repo",
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitProcessStarted emits a process:started event with stage/runtime/command", () => {
    const received = collect();
    emitter.emitProcessStarted("run-4", "proc-1", "Implementing", "claude-code", "claude -p");

    expect(received[0]).toEqual({
      type: "process:started",
      runId: "run-4",
      processId: "proc-1",
      stage: "Implementing",
      runtime: "claude-code",
      command: "claude -p",
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitProcessOutput emits a process:output event with the raw chunk", () => {
    const received = collect();
    emitter.emitProcessOutput("run-5", "proc-2", "partial stdout chunk");

    expect(received[0]).toEqual({
      type: "process:output",
      runId: "run-5",
      processId: "proc-2",
      chunk: "partial stdout chunk",
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitProcessCompleted emits a process:completed event with exitCode and durationMs", () => {
    const received = collect();
    emitter.emitProcessCompleted("run-6", "proc-3", "AIReview", "codex", 1, 4321);

    expect(received[0]).toEqual({
      type: "process:completed",
      runId: "run-6",
      processId: "proc-3",
      stage: "AIReview",
      runtime: "codex",
      exitCode: 1,
      durationMs: 4321,
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitQuestionsAnswered emits a run:questions-answered event with questionCount", () => {
    const received = collect();
    emitter.emitQuestionsAnswered("run-7", 2);

    expect(received[0]).toEqual({
      type: "run:questions-answered",
      runId: "run-7",
      questionCount: 2,
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("emitChatReply emits a run:chat-reply event with reply text and durationMs", () => {
    const received = collect();
    emitter.emitChatReply("run-8", "Here is the answer", 777);

    expect(received[0]).toEqual({
      type: "run:chat-reply",
      runId: "run-8",
      reply: "Here is the answer",
      durationMs: 777,
      timestamp: "2024-03-01T12:00:00.000Z",
    });
  });

  it("does not throw and delivers nothing when there are zero subscribers", () => {
    expect(() => emitter.emitStateChanged("run-9", "Todo", "Planning")).not.toThrow();
  });

  it("delivers the same event to multiple subscribers", () => {
    const a: DashboardEvent[] = [];
    const b: DashboardEvent[] = [];
    emitter.on("dashboard", (e: DashboardEvent) => a.push(e));
    emitter.on("dashboard", (e: DashboardEvent) => b.push(e));

    emitter.emitRunCreated("run-10", "LIN-1", "repo");

    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0]).toEqual(b[0]);
  });

  it("stops delivering to a subscriber after it unsubscribes with off()", () => {
    const received: DashboardEvent[] = [];
    const handler = (e: DashboardEvent) => received.push(e);
    emitter.on("dashboard", handler);
    emitter.emitRunCreated("run-11", "LIN-1", "repo");
    emitter.off("dashboard", handler);
    emitter.emitRunCreated("run-12", "LIN-1", "repo");

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({ runId: "run-11" });
  });
});
