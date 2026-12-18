import { describe, it, expect, vi } from "vitest";
import { RunEventEmitter, type DashboardEvent } from "../../src/api/runEventEmitter.js";

describe("RunEventEmitter", () => {
  function captureOne(emitter: RunEventEmitter): Promise<DashboardEvent> {
    return new Promise((resolve) => {
      emitter.once("dashboard", (event: DashboardEvent) => resolve(event));
    });
  }

  it("emitStateChanged emits a run:state-changed event with from/to and an ISO timestamp", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitStateChanged("run-1", "Planning", "AwaitingApproval");
    const event = await pending;
    expect(event).toMatchObject({
      type: "run:state-changed",
      runId: "run-1",
      from: "Planning",
      to: "AwaitingApproval",
    });
    expect(new Date((event as { timestamp: string }).timestamp).toISOString()).toBe(
      (event as { timestamp: string }).timestamp,
    );
  });

  it("emitArtifactCreated emits the artifact type and version", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitArtifactCreated("run-2", "plan", 3);
    const event = await pending;
    expect(event).toMatchObject({
      type: "run:artifact-created",
      runId: "run-2",
      artifactType: "plan",
      version: 3,
    });
  });

  it("emitRunCreated emits the issue id and repo", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitRunCreated("run-3", "LIN-42", "my-org/my-repo");
    const event = await pending;
    expect(event).toMatchObject({
      type: "run:created",
      runId: "run-3",
      issueId: "LIN-42",
      repo: "my-org/my-repo",
    });
  });

  it("emitProcessStarted emits stage, runtime, and command", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitProcessStarted("run-4", "proc-1", "executor", "claude-code", "claude run");
    const event = await pending;
    expect(event).toMatchObject({
      type: "process:started",
      runId: "run-4",
      processId: "proc-1",
      stage: "executor",
      runtime: "claude-code",
      command: "claude run",
    });
  });

  it("emitProcessOutput emits the raw chunk", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitProcessOutput("run-5", "proc-2", "some stdout line\n");
    const event = await pending;
    expect(event).toMatchObject({
      type: "process:output",
      runId: "run-5",
      processId: "proc-2",
      chunk: "some stdout line\n",
    });
  });

  it("emitProcessCompleted emits exit code and duration, including non-zero exit codes", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitProcessCompleted("run-6", "proc-3", "reviewer", "codex", 1, 4321);
    const event = await pending;
    expect(event).toMatchObject({
      type: "process:completed",
      runId: "run-6",
      processId: "proc-3",
      stage: "reviewer",
      runtime: "codex",
      exitCode: 1,
      durationMs: 4321,
    });
  });

  it("emitQuestionsAnswered emits the question count", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitQuestionsAnswered("run-7", 5);
    const event = await pending;
    expect(event).toMatchObject({
      type: "run:questions-answered",
      runId: "run-7",
      questionCount: 5,
    });
  });

  it("emitChatReply emits the reply text and duration", async () => {
    const emitter = new RunEventEmitter();
    const pending = captureOne(emitter);
    emitter.emitChatReply("run-8", "Here is the answer.", 987);
    const event = await pending;
    expect(event).toMatchObject({
      type: "run:chat-reply",
      runId: "run-8",
      reply: "Here is the answer.",
      durationMs: 987,
    });
  });

  it("delivers events to multiple listeners and stops delivering after a listener is removed", () => {
    const emitter = new RunEventEmitter();
    const first = vi.fn();
    const second = vi.fn();
    emitter.on("dashboard", first);
    emitter.on("dashboard", second);

    emitter.emitRunCreated("run-9", "LIN-9", "repo-9");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    emitter.off("dashboard", second);
    emitter.emitRunCreated("run-10", "LIN-10", "repo-10");
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
