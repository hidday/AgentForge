import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

function listen(emitter: RunEventEmitter): DashboardEvent[] {
  const events: DashboardEvent[] = [];
  emitter.on("dashboard", (event: DashboardEvent) => events.push(event));
  return events;
}

describe("RunEventEmitter", () => {
  it("emits a run:state-changed event with the from/to states and an ISO timestamp", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);

    emitter.emitStateChanged("run-1", "Planning", "PlanReview");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "PlanReview",
    });
    expect(() => new Date((events[0] as { timestamp: string }).timestamp)).not.toThrow();
    expect(new Date((events[0] as { timestamp: string }).timestamp).toISOString()).toBe(
      (events[0] as { timestamp: string }).timestamp,
    );
  });

  it("emits a run:artifact-created event with type and version", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitArtifactCreated("run-1", "Plan", 3);
    expect(events[0]).toMatchObject({ type: "run:artifact-created", runId: "run-1", artifactType: "Plan", version: 3 });
  });

  it("emits a run:created event with issueId and repo", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitRunCreated("run-1", "LIN-1", "test-repo");
    expect(events[0]).toMatchObject({ type: "run:created", runId: "run-1", issueId: "LIN-1", repo: "test-repo" });
  });

  it("emits a process:started event with stage, runtime, and command", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitProcessStarted("run-1", "proc-1", "planner", "claude-code", "claude --print");
    expect(events[0]).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "planner",
      runtime: "claude-code",
      command: "claude --print",
    });
  });

  it("emits a process:output event carrying the output chunk", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitProcessOutput("run-1", "proc-1", "partial stdout chunk");
    expect(events[0]).toMatchObject({ type: "process:output", runId: "run-1", processId: "proc-1", chunk: "partial stdout chunk" });
  });

  it("emits a process:completed event with exitCode and durationMs", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitProcessCompleted("run-1", "proc-1", "executor", "claude-code", 1, 4500);
    expect(events[0]).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      exitCode: 1,
      durationMs: 4500,
    });
  });

  it("emits a run:questions-answered event with the question count", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitQuestionsAnswered("run-1", 2);
    expect(events[0]).toMatchObject({ type: "run:questions-answered", runId: "run-1", questionCount: 2 });
  });

  it("emits a run:chat-reply event with reply text and durationMs", () => {
    const emitter = new RunEventEmitter();
    const events = listen(emitter);
    emitter.emitChatReply("run-1", "Here's the status...", 1200);
    expect(events[0]).toMatchObject({ type: "run:chat-reply", runId: "run-1", reply: "Here's the status...", durationMs: 1200 });
  });

  it("delivers an event to multiple subscribers, and stops delivering after unsubscribe", () => {
    const emitter = new RunEventEmitter();
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    emitter.on("dashboard", listenerA);
    emitter.on("dashboard", listenerB);

    emitter.emitRunCreated("run-1", "LIN-1", "test-repo");
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(1);

    emitter.off("dashboard", listenerA);
    emitter.emitRunCreated("run-2", "LIN-2", "test-repo");

    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerB).toHaveBeenCalledTimes(2);
  });

  it("does not emit anything on the 'dashboard' channel when there are no listeners (no throw)", () => {
    const emitter = new RunEventEmitter();
    expect(() => emitter.emitStateChanged("run-1", "Todo", "Planning")).not.toThrow();
  });
});
