import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { watch, createWriteStream } from "node:fs";
import type { WriteStream } from "node:fs";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessContext, ProcessResult, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

// Keep every real fs function (mkdirSync, readFileSync, writeFileSync, readdirSync,
// existsSync) intact. `watch` is replaced so the orphan tail-watcher tests can be
// driven deterministically instead of relying on real OS file-watch events, and
// `createWriteStream` is wrapped (while still delegating to the real one) so tests
// can grab a handle to the real WriteStream and drive its `error` event.
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    watch: vi.fn(),
    createWriteStream: vi.fn((...args: Parameters<typeof actual.createWriteStream>) =>
      actual.createWriteStream(...args),
    ),
  };
});

const spawnMock = vi.mocked(spawn);
const watchMock = vi.mocked(watch);
const createWriteStreamMock = vi.mocked(createWriteStream);

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeMockEmitter() {
  return {
    emitProcessStarted: vi.fn(),
    emitProcessOutput: vi.fn(),
    emitProcessCompleted: vi.fn(),
  };
}

class FakeChildProcess extends EventEmitter {
  pid = 4242;
  killed = false;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = { write: vi.fn(), end: vi.fn() };
  kill = vi.fn((_signal?: string) => {
    this.killed = true;
    return true;
  });
}

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: "echo",
    args: ["hi"],
    cwd: "/tmp",
    timeoutMs: 5_000,
    ...overrides,
  };
}

let spoolDir: string;

beforeEach(() => {
  spoolDir = mkdtempSync(join(tmpdir(), "foundry-process-runner-"));
  spawnMock.mockReset();
  watchMock.mockReset();
  createWriteStreamMock.mockClear();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  // Some tests leave a real fs.WriteStream mid-open (its `open` syscall is
  // dispatched to libuv's threadpool and reported back on a later event-loop
  // tick). Give it a moment to settle before removing the directory it's
  // opening a file in, otherwise that open can fail with a stray ENOENT after
  // the test has already finished.
  await new Promise((resolve) => setTimeout(resolve, 50));
  try {
    rmSync(spoolDir, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
});

describe("ProcessRunner construction", () => {
  it("creates the spool directory", () => {
    const logger = makeMockLogger();
    new ProcessRunner("real", logger as never, undefined, spoolDir);
    expect(existsSync(spoolDir)).toBe(true);
  });

  it("defaults the spool directory to .foundry/processes under the cwd when none is given", () => {
    const logger = makeMockLogger();
    const fakeCwd = mkdtempSync(join(tmpdir(), "foundry-cwd-"));
    const originalCwd = process.cwd();
    process.chdir(fakeCwd);
    try {
      new ProcessRunner("real", logger as never);
      expect(existsSync(join(fakeCwd, ".foundry", "processes"))).toBe(true);
    } finally {
      process.chdir(originalCwd);
      rmSync(fakeCwd, { recursive: true, force: true });
    }
  });
});

describe("ProcessRunner.execute — mock mode", () => {
  it("delegates to the configured mock handler and returns its result", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const mockResult: ProcessResult = {
      stdout: "mock stdout",
      stderr: "",
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
    };
    const handler = vi.fn().mockResolvedValue(mockResult);
    runner.setMockHandler(handler);

    const options = baseOptions();
    const result = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(result).toBe(mockResult);
    expect(logger.debug).toHaveBeenCalledWith(
      { command: options.command, args: options.args, cwd: options.cwd },
      "Executing mock process",
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("rejects when mock mode is active but no handler was configured", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);

    await expect(runner.execute(baseOptions())).rejects.toThrow(
      "Mock mode enabled but no mock handler configured",
    );
  });
});

describe("ProcessRunner.execute — real mode: happy path", () => {
  it("captures stdout/stderr, reports exit code and duration, and resolves timedOut:false", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions());
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;

    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("a warning"));
    child.emit("close", 0);

    const result = await promise;

    expect(result.stdout).toBe("hello world");
    expect(result.stderr).toBe("a warning");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(typeof result.durationMs).toBe("number");
    expect(result.durationMs).toBeGreaterThanOrEqual(0);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", exitCode: 0 }),
      "Process completed",
    );
  });

  it("resolves (does not reject) with a non-zero exit code", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions());
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    child.emit("close", 1);

    const result = await promise;
    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
  });

  it("defaults exitCode to 1 when the close event reports a null code", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions());
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("rejects when the child process emits an error event", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions());
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const err = new Error("spawn ENOENT");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("spawn ENOENT");
  });
});

describe("ProcessRunner.execute — stdin handling", () => {
  it("writes stdinData and ends stdin when provided", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions({ stdinData: "hello from stdin" }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;

    expect(child.stdin.write).toHaveBeenCalledWith("hello from stdin");
    expect(child.stdin.end).toHaveBeenCalledTimes(1);

    child.emit("close", 0);
    await promise;
  });

  it("only ends stdin (no write) when stdinData is not provided", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions());
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;

    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(child.stdin.end).toHaveBeenCalledTimes(1);

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner.execute — timeout handling", () => {
  it("kills with SIGTERM on timeout, marks timedOut, and rejects with AgentTimeoutError", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions({ timeoutMs: 1_000 }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;

    await vi.advanceTimersByTimeAsync(1_000);

    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.kill).toHaveBeenCalledTimes(1);

    // Simulate the OS actually terminating the process after SIGTERM.
    child.emit("close", null);

    await expect(promise).rejects.toThrow(AgentTimeoutError);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", timeoutMs: 1_000 }),
      "Process timed out",
    );
  });

  it("escalates to SIGKILL after 5s if the process ignores SIGTERM", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    const child = new FakeChildProcess();
    // Simulate a process that ignores SIGTERM (killed flag never flips).
    child.kill = vi.fn(() => true);
    spawnMock.mockImplementation(() => child as never);

    const promise = runner.execute(baseOptions({ timeoutMs: 1_000 }));

    await vi.advanceTimersByTimeAsync(1_000);
    expect(child.kill).toHaveBeenNthCalledWith(1, "SIGTERM");

    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.kill).toHaveBeenNthCalledWith(2, "SIGKILL");
    expect(child.kill).toHaveBeenCalledTimes(2);

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("does not escalate to SIGKILL if the process is already killed before the grace period", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions({ timeoutMs: 1_000 }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;

    await vi.advanceTimersByTimeAsync(1_000 + 5_000);
    // FakeChildProcess.kill() sets killed=true synchronously on the first call,
    // so the SIGKILL branch must be skipped.
    expect(child.kill).toHaveBeenCalledTimes(1);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("uses the command as the error label when no context is provided", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions({ command: "my-cli", timeoutMs: 500 }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    await vi.advanceTimersByTimeAsync(500);
    child.emit("close", null);

    await expect(promise).rejects.toMatchObject({ agent: "my-cli" });
  });

  it("uses '<runtime>/<stage>' as the error label when context is provided", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-1", stage: "planner", runtime: "claude-code" };
    const promise = runner.execute(baseOptions({ timeoutMs: 500, context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    await vi.advanceTimersByTimeAsync(500);
    child.emit("close", null);

    await expect(promise).rejects.toMatchObject({ agent: "claude-code/planner" });
  });
});

describe("ProcessRunner.execute — process tracking (context provided)", () => {
  it("registers an active process, writes a manifest, and emits process:started", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-42", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      pid: child.pid,
      command: "echo",
      runId: "run-42",
      stage: "executor",
      runtime: "codex",
    });
    expect(typeof active[0]!.id).toBe("string");
    expect(active[0]!.elapsedMs).toBeGreaterThanOrEqual(0);

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-42",
      active[0]!.id,
      "executor",
      "codex",
      "echo",
    );

    const manifestPath = join(spoolDir, `${active[0]!.id}.json`);
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest).toMatchObject({
      pid: child.pid,
      command: "echo",
      runId: "run-42",
      stage: "executor",
      runtime: "codex",
    });
    expect(manifest.completedAt).toBeUndefined();

    child.emit("close", 0);
    await promise;
  });

  it("removes the active process and emits process:completed on close", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-42", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    child.emit("close", 3);
    const result = await promise;

    expect(result.exitCode).toBe(3);
    expect(runner.getActiveProcesses()).toHaveLength(0);

    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-42",
      processId,
      "executor",
      "codex",
      3,
      result.durationMs,
    );

    const manifestPath = join(spoolDir, `${processId}.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.exitCode).toBe(3);
    expect(typeof manifest.completedAt).toBe("string");

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId, exitCode: 3, runId: "run-42" }),
      "Agent process completed",
    );
  });

  it("does not track a process when no context is provided", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const promise = runner.execute(baseOptions());
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    expect(runner.getActiveProcesses()).toHaveLength(0);

    child.emit("close", 0);
    await promise;
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("cleans up the tracked process and emits process:completed even on a spawn error", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-err", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    child.emit("error", new Error("boom"));

    await expect(promise).rejects.toThrow("boom");
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-err",
      processId,
      "executor",
      "codex",
      -1,
      expect.any(Number),
    );
  });

  it("logs a warning (and does not crash) when the per-process log stream emits an error", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-stream-err", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    const logStream = createWriteStreamMock.mock.results[0]!.value as WriteStream;
    logStream.emit("error", new Error("disk full"));

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId, error: "disk full" }),
      "Failed to write to process log file",
    );

    child.emit("close", 0);
    await promise;
  });

  it("falls back to String(err) when the per-process log stream emits a non-Error value", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-stream-err-2", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    const logStream = createWriteStreamMock.mock.results[0]!.value as WriteStream;
    logStream.emit("error", "a plain string failure");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId, error: "a plain string failure" }),
      "Failed to write to process log file",
    );

    child.emit("close", 0);
    await promise;
  });

  it("does not track and skips manifest/entry creation when the spawned child has no pid", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const child = new FakeChildProcess();
    // @ts-expect-error -- simulating a child_process that never got a pid assigned.
    child.pid = undefined;
    spawnMock.mockImplementation(() => child as never);

    const context: ProcessContext = { runId: "run-no-pid", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));

    // No entry/manifest is created because `child.pid` is falsy.
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();

    child.emit("close", 0);
    const result = await promise;

    expect(result.exitCode).toBe(0);
    // cleanupProcess(processId, ...) is still invoked (processId was generated
    // from `context`), but finds no tracked entry and returns early.
    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
  });

  it("silently tolerates a manifest file that disappears before cleanup runs", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-manifest-gone", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    rmSync(join(spoolDir, `${processId}.json`));

    child.emit("close", 0);
    const result = await promise;

    expect(result.exitCode).toBe(0);
    // cleanupProcess still removed the in-memory entry and emitted completion,
    // it just couldn't rewrite the (now missing) manifest file.
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalled();
  });
});

describe("ProcessRunner — output buffering, throttling, and rolling buffer", () => {
  it("emits the first output chunk immediately and throttles an immediate second chunk", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-throttle", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    child.stdout.emit("data", Buffer.from("chunk-one"));
    child.stdout.emit("data", Buffer.from("chunk-two"));

    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
    expect(emitter.emitProcessOutput).toHaveBeenCalledWith("run-throttle", processId, "chunk-one");

    // Both chunks still land in the in-memory rolling buffer even though only
    // the first one was emitted to the dashboard.
    expect(runner.getProcessOutput(processId)).toBe("chunk-onechunk-two");

    child.emit("close", 0);
    await promise;
  });

  it("emits only the last 500 characters of a chunk larger than the emit cap", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-cap", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    const bigChunk = "y".repeat(600) + "[TAIL]";
    child.stdout.emit("data", Buffer.from(bigChunk));

    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
    const [, , emittedChunk] = emitter.emitProcessOutput.mock.calls[0]!;
    expect(emittedChunk).toHaveLength(500);
    expect(emittedChunk.endsWith("[TAIL]")).toBe(true);

    child.emit("close", 0);
    await promise;
  });

  it("trims the rolling buffer to the last 8KB of output", async () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-rolling", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    const hugeChunk = "z".repeat(9 * 1024) + "[END]";
    child.stdout.emit("data", Buffer.from(hugeChunk));

    const buffered = runner.getProcessOutput(processId);
    expect(buffered).not.toBeNull();
    expect(buffered!.length).toBe(8 * 1024);
    expect(buffered!.endsWith("[END]")).toBe(true);

    child.emit("close", 0);
    await promise;
  });

  it("does not throttle-emit when there is no emitter configured", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    spawnMock.mockImplementation(() => new FakeChildProcess() as never);

    const context: ProcessContext = { runId: "run-no-emitter", stage: "executor", runtime: "codex" };
    const promise = runner.execute(baseOptions({ context }));
    const child = spawnMock.mock.results[0]!.value as FakeChildProcess;
    const [{ id: processId }] = runner.getActiveProcesses();

    // Should not throw even though there's no emitter to notify.
    child.stdout.emit("data", Buffer.from("no emitter here"));
    expect(runner.getProcessOutput(processId)).toBe("no emitter here");

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner.getProcessOutput", () => {
  it("returns null when the process is neither active nor has a log file on disk", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    expect(runner.getProcessOutput("does-not-exist")).toBeNull();
  });

  it("reads and tail-truncates the on-disk log file for a completed process", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const content = "w".repeat(9 * 1024) + "[DISK_TAIL]";
    writeFileSync(join(spoolDir, "completed-id.log"), content);

    const output = runner.getProcessOutput("completed-id");
    expect(output).not.toBeNull();
    expect(output!.length).toBe(8 * 1024);
    expect(output!.endsWith("[DISK_TAIL]")).toBe(true);
  });

  it("returns null when the log path exists but cannot be read as a file", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    // A directory with the expected log filename exists but readFileSync on it throws (EISDIR).
    mkdirSync(join(spoolDir, "weird-id.log"));

    expect(runner.getProcessOutput("weird-id")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("returns silently when the spool directory cannot be read", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    rmSync(spoolDir, { recursive: true, force: true });

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("skips manifests that already have a completedAt", () => {
    const logger = makeMockLogger();
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    writeFileSync(
      join(spoolDir, "done.json"),
      JSON.stringify({
        id: "done",
        pid: 1,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done.log"),
        completedAt: new Date().toISOString(),
      }),
    );

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(killSpy).not.toHaveBeenCalled();
  });

  it("logs a warning and continues past a manifest file that is not valid JSON", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    writeFileSync(join(spoolDir, "broken.json"), "{ this is not json");

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("marks a dead orphan (pid not alive) as crashed and rewrites its manifest", () => {
    const logger = makeMockLogger();
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const manifestPath = join(spoolDir, "dead-proc.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "dead-proc",
        pid: 999_999,
        command: "ghost",
        args: [],
        runId: "r1",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead-proc.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-proc", pid: 999_999 }),
      "Orphaned agent process is dead, marking crashed",
    );
    expect(runner.getActiveProcesses()).toHaveLength(0);

    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.crashed).toBe(true);
    expect(manifest.exitCode).toBe(-1);
    expect(typeof manifest.completedAt).toBe("string");
  });

  it("rehydrates a live orphan: registers it, emits process:started, and preloads its rolling buffer", () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    let capturedWatchCallback: (() => void) | undefined;
    const fakeWatcher = { close: vi.fn() };
    watchMock.mockImplementation((_path, cb) => {
      capturedWatchCallback = cb as () => void;
      return fakeWatcher as never;
    });

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const logPath = join(spoolDir, "live-proc.log");
    writeFileSync(logPath, "existing-logs\n");
    writeFileSync(
      join(spoolDir, "live-proc.json"),
      JSON.stringify({
        id: "live-proc",
        pid: 123,
        command: "long-runner",
        args: ["--flag"],
        runId: "run-live",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "live-proc", pid: 123, stage: "executor" }),
      "Rehydrating orphaned agent process",
    );
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-live",
      "live-proc",
      "executor",
      "codex",
      "long-runner",
    );

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: "live-proc", pid: 123, runId: "run-live" });
    expect(runner.getProcessOutput("live-proc")).toBe("existing-logs\n");
    expect(capturedWatchCallback).toBeTypeOf("function");
  });

  it("logs a warning (and does not crash) when a rehydrated orphan's log stream emits an error", () => {
    const logger = makeMockLogger();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    watchMock.mockImplementation(() => ({ close: vi.fn() }) as never);

    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    const logPath = join(spoolDir, "stream-err-orphan.log");
    writeFileSync(logPath, "data");
    writeFileSync(
      join(spoolDir, "stream-err-orphan.json"),
      JSON.stringify({
        id: "stream-err-orphan",
        pid: 558,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();

    const logStream = createWriteStreamMock.mock.results[0]!.value as WriteStream;
    logStream.emit("error", new Error("EACCES"));

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "stream-err-orphan", error: "EACCES" }),
      "Failed to write to orphaned process log file",
    );
  });

  it("falls back to String(err) when a rehydrated orphan's log stream emits a non-Error value", () => {
    const logger = makeMockLogger();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    watchMock.mockImplementation(() => ({ close: vi.fn() }) as never);

    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    const logPath = join(spoolDir, "stream-err-orphan-2.log");
    writeFileSync(logPath, "data");
    writeFileSync(
      join(spoolDir, "stream-err-orphan-2.json"),
      JSON.stringify({
        id: "stream-err-orphan-2",
        pid: 560,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();

    const logStream = createWriteStreamMock.mock.results[0]!.value as WriteStream;
    logStream.emit("error", "not-an-error-instance");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "stream-err-orphan-2", error: "not-an-error-instance" }),
      "Failed to write to orphaned process log file",
    );
  });

  it("falls back to String(err) in the 'Failed to process manifest' log when a non-Error is thrown", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    writeFileSync(
      join(spoolDir, "weird-throw.json"),
      JSON.stringify({
        id: "weird-throw",
        pid: 1,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "weird-throw.log"),
      }),
    );

    const parseSpy = vi.spyOn(JSON, "parse").mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "plain-string-throw";
    });

    try {
      runner.rehydrateOrphans();
    } finally {
      parseSpy.mockRestore();
    }

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "weird-throw.json", error: "plain-string-throw" }),
      "Failed to process manifest",
    );
  });

  it("returns early from finalizeOrphan (no double-emit) when it runs twice for the same processId", async () => {
    // Simulates calling rehydrateOrphans() twice for the same still-alive orphan:
    // two independent watchers/poll-intervals end up tracking the same processId,
    // and when the process dies both race to finalize it.
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    let alive = true;
    vi.spyOn(process, "kill").mockImplementation(() => {
      if (!alive) throw new Error("ESRCH");
      return true;
    });
    watchMock.mockImplementation(() => ({ close: vi.fn() }) as never);

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "double-rehydrate.log");
    writeFileSync(logPath, "data");
    writeFileSync(
      join(spoolDir, "double-rehydrate.json"),
      JSON.stringify({
        id: "double-rehydrate",
        pid: 561,
        command: "x",
        args: [],
        runId: "run-double",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    alive = false;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    // Only the first of the two races actually finalizes; the second finds no
    // entry left and returns without emitting again.
    expect(emitter.emitProcessCompleted).toHaveBeenCalledTimes(1);
  });

  it("appends new log content to the rolling buffer when the watcher callback fires", () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    let capturedWatchCallback: (() => void) | undefined;
    watchMock.mockImplementation((_path, cb) => {
      capturedWatchCallback = cb as () => void;
      return { close: vi.fn() } as never;
    });

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "tailed.log");
    writeFileSync(logPath, "baseline");
    writeFileSync(
      join(spoolDir, "tailed.json"),
      JSON.stringify({
        id: "tailed",
        pid: 321,
        command: "tail-me",
        args: [],
        runId: "run-tail",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(capturedWatchCallback).toBeTypeOf("function");

    writeFileSync(logPath, "baselineNEW_CHUNK");
    capturedWatchCallback!();

    expect(runner.getProcessOutput("tailed")).toBe("baselineNEW_CHUNK");
    expect(emitter.emitProcessOutput).toHaveBeenCalledWith("run-tail", "tailed", "NEW_CHUNK");
  });

  it("does nothing (buffer unchanged) when the watcher fires but content hasn't grown", () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    let capturedWatchCallback: (() => void) | undefined;
    const fakeWatcher = { close: vi.fn() };
    watchMock.mockImplementation((_path, cb) => {
      capturedWatchCallback = cb as () => void;
      return fakeWatcher as never;
    });

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "vanished.log");
    writeFileSync(logPath, "data");
    writeFileSync(
      join(spoolDir, "vanished.json"),
      JSON.stringify({
        id: "vanished",
        pid: 555,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(capturedWatchCallback).toBeTypeOf("function");

    // Fires without the file having grown: content.length > lastSize is false,
    // so nothing should be appended or emitted, and the watcher stays open.
    capturedWatchCallback!();
    expect(emitter.emitProcessOutput).not.toHaveBeenCalled();
    expect(fakeWatcher.close).not.toHaveBeenCalled();
    expect(runner.getProcessOutput("vanished")).toBe("data");
  });

  it("closes the watcher and does nothing when its callback fires after the entry is gone", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    let alive = true;
    vi.spyOn(process, "kill").mockImplementation(() => {
      if (!alive) throw new Error("ESRCH");
      return true;
    });
    let capturedWatchCallback: (() => void) | undefined;
    const fakeWatcher = { close: vi.fn() };
    watchMock.mockImplementation((_path, cb) => {
      capturedWatchCallback = cb as () => void;
      return fakeWatcher as never;
    });

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "gone-entry.log");
    writeFileSync(logPath, "data");
    writeFileSync(
      join(spoolDir, "gone-entry.json"),
      JSON.stringify({
        id: "gone-entry",
        pid: 556,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(capturedWatchCallback).toBeTypeOf("function");

    // Drive the liveness poll until the orphan is finalized (entry removed).
    alive = false;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(fakeWatcher.close).toHaveBeenCalledTimes(1);

    // The watcher callback itself must also be defensive: if it fires again
    // after the entry has been removed, it should close the watcher and
    // return without throwing.
    capturedWatchCallback!();
    expect(fakeWatcher.close).toHaveBeenCalledTimes(2);
  });

  it("swallows a read error from the watcher callback (e.g. the log file briefly disappears)", () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    let capturedWatchCallback: (() => void) | undefined;
    watchMock.mockImplementation((_path, cb) => {
      capturedWatchCallback = cb as () => void;
      return { close: vi.fn() } as never;
    });

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "flaky-read.log");
    writeFileSync(logPath, "data");
    writeFileSync(
      join(spoolDir, "flaky-read.json"),
      JSON.stringify({
        id: "flaky-read",
        pid: 557,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(capturedWatchCallback).toBeTypeOf("function");

    // The log file disappears between the fs.watch event firing and the
    // callback's own readFileSync call.
    rmSync(logPath);

    expect(() => capturedWatchCallback!()).not.toThrow();
    expect(emitter.emitProcessOutput).not.toHaveBeenCalled();
  });

  it("detects orphan death via the liveness poll, finalizes it, and emits process:completed", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    let alive = true;
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      if (!alive) throw new Error("ESRCH");
      return true;
    });
    const fakeWatcher = { close: vi.fn() };
    watchMock.mockImplementation(() => fakeWatcher as never);

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "poll-death.log");
    writeFileSync(logPath, "log");
    const manifestPath = join(spoolDir, "poll-death.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "poll-death",
        pid: 777,
        command: "slow",
        args: [],
        runId: "run-poll",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    // First poll tick: still alive, nothing changes.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runner.getActiveProcesses()).toHaveLength(1);
    expect(fakeWatcher.close).not.toHaveBeenCalled();

    // Process dies; next poll tick should finalize it.
    alive = false;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(fakeWatcher.close).toHaveBeenCalledTimes(1);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-poll",
      "poll-death",
      "executor",
      "codex",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "poll-death", pid: 777 }),
      "Orphaned process has exited",
    );

    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.exitCode).toBe(-1);
    expect(typeof manifest.completedAt).toBe("string");

    killSpy.mockRestore();
  });

  it("still finalizes (and emits process:completed) when the orphan's manifest file is gone by the time it's detected dead", async () => {
    vi.useFakeTimers();
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    let alive = true;
    vi.spyOn(process, "kill").mockImplementation(() => {
      if (!alive) throw new Error("ESRCH");
      return true;
    });
    watchMock.mockImplementation(() => ({ close: vi.fn() }) as never);

    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const logPath = join(spoolDir, "manifest-gone.log");
    writeFileSync(logPath, "log");
    const manifestPath = join(spoolDir, "manifest-gone.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "manifest-gone",
        pid: 559,
        command: "slow",
        args: [],
        runId: "run-manifest-gone",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    // Manifest disappears before the poll detects the process has died.
    rmSync(manifestPath);
    alive = false;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-manifest-gone",
      "manifest-gone",
      "executor",
      "codex",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "manifest-gone", pid: 559 }),
      "Orphaned process has exited",
    );
  });

  it("tolerates a missing log file for a live orphan (no rolling-buffer preload)", () => {
    const logger = makeMockLogger();
    vi.spyOn(process, "kill").mockImplementation(() => true);
    watchMock.mockImplementation(() => ({ close: vi.fn() }) as never);

    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    const logPath = join(spoolDir, "no-log-yet.log");
    // Note: logPath is intentionally never created.
    writeFileSync(
      join(spoolDir, "no-log-yet.json"),
      JSON.stringify({
        id: "no-log-yet",
        pid: 111,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(runner.getProcessOutput("no-log-yet")).toBe("");
  });
});
