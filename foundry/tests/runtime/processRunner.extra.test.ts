import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

const fsMock = vi.hoisted(() => ({
  mkdirSync: vi.fn(),
  createWriteStream: vi.fn(),
  readFileSync: vi.fn(),
  readdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  existsSync: vi.fn(),
  watch: vi.fn(),
}));

vi.mock("node:fs", () => fsMock);

const childProcessMock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => childProcessMock);

const { ProcessRunner } = await import("../../src/runtime/processRunner.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

class FakeChildProcess extends EventEmitter {
  pid = 4242;
  killed = false;
  stdin = { write: vi.fn(), end: vi.fn() };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn((_signal?: string) => {
    this.killed = true;
  });
}

function makeFakeWriteStream() {
  return { write: vi.fn(), end: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
  fsMock.createWriteStream.mockImplementation(() => makeFakeWriteStream());
  fsMock.existsSync.mockReturnValue(false);
  fsMock.readFileSync.mockImplementation(() => {
    throw new Error("ENOENT");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ProcessRunner.appendToBuffer — rolling buffer truncation and emit throttling", () => {
  it("truncates the live rolling buffer to ROLLING_BUFFER_MAX (8KiB) once exceeded", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({
      command: "run-agent",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    const [{ id: processId }] = runner.getActiveProcesses();

    // Emit well over 8KiB total so the rolling buffer must truncate; the
    // first (small) chunk should be pushed out entirely by the truncation.
    child.stdout.emit("data", Buffer.from("A".repeat(1000)));
    child.stdout.emit("data", Buffer.from("B".repeat(9000)));

    const liveBuffer = runner.getProcessOutput(processId)!;
    expect(liveBuffer.length).toBe(8 * 1024);
    // Truncation keeps the tail, so the start ("A"s) should be gone.
    expect(liveBuffer.startsWith("A")).toBe(false);
    expect(liveBuffer.endsWith("B")).toBe(true);

    child.emit("close", 0);
    await promise;
  });

  it("throttles emitProcessOutput calls within OUTPUT_THROTTLE_MS but emits again after the window", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);
    const emitter = {
      emitProcessStarted: vi.fn(),
      emitProcessOutput: vi.fn(),
      emitProcessCompleted: vi.fn(),
    };

    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, "/tmp/spool");
    const promise = runner.execute({
      command: "run-agent",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    child.stdout.emit("data", Buffer.from("first chunk"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    // Still within the 250ms throttle window — should not emit again.
    child.stdout.emit("data", Buffer.from("second chunk"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    // Advance past the throttle window, then a further write emits again.
    await vi.advanceTimersByTimeAsync(300);
    child.stdout.emit("data", Buffer.from("third chunk"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);

    child.emit("close", 0);
    await promise;
  });

  it("does not throw or attempt to emit when no emitter is configured", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({
      command: "run-agent",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    expect(() => child.stdout.emit("data", Buffer.from("chunk"))).not.toThrow();

    child.emit("close", 0);
    await promise;
  });
});
