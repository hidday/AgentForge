import { describe, it, expect } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

function captureOne(emitter: RunEventEmitter): Promise<DashboardEvent> {
  return new Promise((resolve) => emitter.once("dashboard", resolve));
}

describe("RunEventEmitter", () => {
  it("emitStateChanged publishes a run:state-changed event with from/to", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitStateChanged("run-1", "Todo", "Planning");

    const event = await promise;
    expect(event).toMatchObject({ type: "run:state-changed", runId: "run-1", from: "Todo", to: "Planning" });
    expect(event.timestamp).toEqual(expect.any(String));
  });

  it("emitArtifactCreated publishes a run:artifact-created event", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitArtifactCreated("run-1", "Plan", 2);

    expect(await promise).toMatchObject({
      type: "run:artifact-created",
      runId: "run-1",
      artifactType: "Plan",
      version: 2,
    });
  });

  it("emitRunCreated publishes a run:created event", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

    expect(await promise).toMatchObject({
      type: "run:created",
      runId: "run-1",
      issueId: "LIN-1",
      repo: "org/repo",
    });
  });

  it("emitProcessStarted publishes a process:started event", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitProcessStarted("run-1", "proc-1", "executor", "claude-code", "claude");

    expect(await promise).toMatchObject({
      type: "process:started",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      command: "claude",
    });
  });

  it("emitProcessOutput publishes a process:output event with the chunk", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitProcessOutput("run-1", "proc-1", "some output");

    expect(await promise).toMatchObject({
      type: "process:output",
      runId: "run-1",
      processId: "proc-1",
      chunk: "some output",
    });
  });

  it("emitProcessCompleted publishes a process:completed event with exitCode/durationMs", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitProcessCompleted("run-1", "proc-1", "executor", "claude-code", 0, 1500);

    expect(await promise).toMatchObject({
      type: "process:completed",
      runId: "run-1",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      exitCode: 0,
      durationMs: 1500,
    });
  });

  it("emitQuestionsAnswered publishes a run:questions-answered event", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitQuestionsAnswered("run-1", 3);

    expect(await promise).toMatchObject({
      type: "run:questions-answered",
      runId: "run-1",
      questionCount: 3,
    });
  });

  it("emitChatReply publishes a run:chat-reply event", async () => {
    const emitter = new RunEventEmitter();
    const promise = captureOne(emitter);
    emitter.emitChatReply("run-1", "here is my answer", 800);

    expect(await promise).toMatchObject({
      type: "run:chat-reply",
      runId: "run-1",
      reply: "here is my answer",
      durationMs: 800,
    });
  });

  it("supports multiple subscribers receiving the same event", () => {
    const emitter = new RunEventEmitter();
    const received: DashboardEvent[] = [];
    emitter.on("dashboard", (e: DashboardEvent) => received.push(e));
    emitter.on("dashboard", (e: DashboardEvent) => received.push(e));

    emitter.emitRunCreated("run-1", "LIN-1", "org/repo");

    expect(received).toHaveLength(2);
  });
});
