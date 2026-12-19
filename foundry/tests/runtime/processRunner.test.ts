import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { watch, createWriteStream } from "node:fs";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

vi.mock("node:fs", async () => {
  const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
  return {
    ...actual,
    watch: vi.fn(),
    createWriteStream: vi.fn(),
    readFileSync: vi.fn(actual.readFileSync),
  };
});

const mockSpawn = vi.mocked(spawn);
const mockWatch = vi.mocked(watch);
const mockCreateWriteStream = vi.mocked(createWriteStream);
const mockReadFileSync = vi.mocked(readFileSync);

function makeFakeWriteStream() {
  return { write: vi.fn(), end: vi.fn() };
}

class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = { write: vi.fn(), end: vi.fn() };
  pid: number | undefined;
  killed = false;
  kill = vi.fn((_signal?: string) => {
    return true;
  });

  constructor(pid: number | undefined = 4242) {
    super();
    this.pid = pid;
  }
}

function makeMockLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeMockEmitter() {
  return {
    emitProcessStarted: vi.fn(),
    emitProcessOutput: vi.fn(),
    emitProcessCompleted: vi.fn(),
  };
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
  spoolDir = mkdtempSync(join(tmpdir(), "process-runner-test-"));
  mockSpawn.mockReset();
  mockWatch.mockReset();
  mockCreateWriteStream.mockReset();
  mockCreateWriteStream.mockImplementation(() => makeFakeWriteStream() as never);
});

afterEach(() => {
  vi.useRealTimers();
  try {
    rmSync(spoolDir, { recursive: true, force: true });
  } catch {
    // best-effort cleanup
  }
});

describe("ProcessRunner — construction", () => {
  it("creates the spool directory if it does not exist", () => {
    const freshDir = join(spoolDir, "nested", "spool");
    expect(existsSync(freshDir)).toBe(false);

    new ProcessRunner("mock", makeMockLogger() as never, undefined, freshDir);

    expect(existsSync(freshDir)).toBe(true);
  });

  it("defaults the spool directory to .foundry/processes under the cwd when none is provided", () => {
    const defaultDir = resolve(".foundry/processes");
    try {
      new ProcessRunner("mock", makeMockLogger() as never);
      expect(existsSync(defaultDir)).toBe(true);
    } finally {
      rmSync(resolve(".foundry"), { recursive: true, force: true });
    }
  });
});

describe("ProcessRunner — mock mode", () => {
  it("throws when execute() is called without a mock handler configured", async () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, spoolDir);
    await expect(runner.execute(baseOptions())).rejects.toThrow(
      "Mock mode enabled but no mock handler configured",
    );
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const expected = { stdout: "ok", stderr: "", exitCode: 0, durationMs: 1, timedOut: false };
    const handler = vi.fn().mockResolvedValue(expected);
    runner.setMockHandler(handler);

    const result = await runner.execute(baseOptions({ command: "my-cli", args: ["--flag"] }));

    expect(result).toEqual(expected);
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ command: "my-cli", args: ["--flag"] }),
    );
    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({ command: "my-cli", args: ["--flag"], cwd: "/tmp" }),
      "Executing mock process",
    );
  });
});

describe("ProcessRunner — real mode, no process context", () => {
  it("spawns with the merged env and pipe stdio, and resolves on a clean exit", async () => {
    const child = new FakeChildProcess();
    mockSpawn.mockReturnValue(child as never);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const promise = runner.execute(
      baseOptions({ command: "my-cli", args: ["a", "b"], cwd: "/work", env: { FOO: "bar" } }),
    );

    expect(mockSpawn).toHaveBeenCalledWith(
      "my-cli",
      ["a", "b"],
      expect.objectContaining({
        cwd: "/work",
        stdio: ["pipe", "pipe", "pipe"],
        env: expect.objectContaining({ FOO: "bar" }),
      }),
    );
    expect(child.stdin.end).toHaveBeenCalled();
    expect(child.stdin.write).not.toHaveBeenCalled();

    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("warn: x"));
    child.emit("close", 0);

    const result = await promise;
    expect(result).toEqual({
      stdout: "hello world",
      stderr: "warn: x",
      exitCode: 0,
      durationMs: expect.any(Number),
      timedOut: false,
    });
  });

  it("writes stdinData to the child's stdin and ends it", async () => {
    const child = new FakeChildProcess();
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions({ stdinData: "the prompt" }));
    expect(child.stdin.write).toHaveBeenCalledWith("the prompt");
    expect(child.stdin.end).toHaveBeenCalled();

    child.emit("close", 0);
    await promise;
  });

  it("defaults a null exit code to 1", async () => {
    const child = new FakeChildProcess();
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("defaults a null exit code to 1 in the manifest when the process is tracked by context", async () => {
    const child = new FakeChildProcess(123);
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-null", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    child.emit("close", null);
    await promise;

    const manifest = JSON.parse(readFileSync(join(spoolDir, `${processId}.json`), "utf-8"));
    expect(manifest.exitCode).toBe(1);
  });

  it("resolves with a non-zero exit code as-is (caller interprets failure)", async () => {
    const child = new FakeChildProcess();
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    child.emit("close", 17);

    const result = await promise;
    expect(result.exitCode).toBe(17);
    expect(result.timedOut).toBe(false);
  });

  it("rejects when the child process emits an 'error' event", async () => {
    const child = new FakeChildProcess();
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    const err = new Error("ENOENT: spawn my-cli");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("ENOENT: spawn my-cli");
  });
});

describe("ProcessRunner — real mode, with process context (active-process tracking)", () => {
  it("tracks an active process, writes a manifest, and emits process:started", async () => {
    const child = new FakeChildProcess(555);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({
        command: "claude",
        context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
      }),
    );

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      pid: 555,
      command: "claude",
      runId: "run-1",
      stage: "planner",
      runtime: "claude-code",
    });
    expect(active[0]!.elapsedMs).toBeGreaterThanOrEqual(0);

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      active[0]!.id,
      "planner",
      "claude-code",
      "claude",
    );

    const manifestPath = join(spoolDir, `${active[0]!.id}.json`);
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest).toMatchObject({ id: active[0]!.id, pid: 555, runId: "run-1" });

    child.emit("close", 0);
    await promise;
  });

  it("buffers stdout/stderr chunks into the rolling buffer and writes them to the log stream", async () => {
    const child = new FakeChildProcess(777);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-2", stage: "executor", runtime: "claude-code" } }),
    );

    const writeStreamInstance = mockCreateWriteStream.mock.results[0]!.value as ReturnType<
      typeof makeFakeWriteStream
    >;
    child.stdout.emit("data", Buffer.from("partial output"));

    expect(runner.getProcessOutput(runner.getActiveProcesses()[0]!.id)).toBe("partial output");
    expect(writeStreamInstance.write).toHaveBeenCalledWith(Buffer.from("partial output"));

    child.emit("close", 0);
    await promise;

    expect(writeStreamInstance.end).toHaveBeenCalled();
  });

  it("cleans up on close: removes from active processes, updates the manifest, and emits process:completed", async () => {
    const child = new FakeChildProcess(888);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-3", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    child.emit("close", 3);
    const result = await promise;

    expect(result.exitCode).toBe(3);
    expect(runner.getActiveProcesses()).toHaveLength(0);

    const manifestPath = join(spoolDir, `${processId}.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.exitCode).toBe(3);
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.durationMs).toEqual(expect.any(Number));

    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-3",
      processId,
      "executor",
      "claude-code",
      3,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId, exitCode: 3, runId: "run-3" }),
      "Agent process completed",
    );
  });

  it("still removes the active process and notifies the emitter when the manifest file is missing at cleanup time", async () => {
    const child = new FakeChildProcess(1010);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-3b", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;
    rmSync(join(spoolDir, `${processId}.json`));

    child.emit("close", 0);
    await promise;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-3b",
      processId,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("cleans up with exit code -1 when the child process errors out", async () => {
    const child = new FakeChildProcess(999);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-4", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    child.emit("error", new Error("spawn failed"));
    await expect(promise).rejects.toThrow("spawn failed");

    expect(runner.getActiveProcesses()).toHaveLength(0);
    const manifest = JSON.parse(readFileSync(join(spoolDir, `${processId}.json`), "utf-8"));
    expect(manifest.exitCode).toBe(-1);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-4",
      processId,
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
  });

  it("does not track an active process when the spawned child has no pid", async () => {
    const child = new FakeChildProcess();
    child.pid = undefined;
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-5", stage: "executor", runtime: "claude-code" } }),
    );

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();

    child.emit("close", 0);
    await promise;

    // cleanupProcess(processId, ...) is called but finds no entry — a no-op.
    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
  });
});

describe("ProcessRunner — rolling buffer and output throttling", () => {
  it("trims the rolling buffer to the last 8KB", async () => {
    const child = new FakeChildProcess(111);
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-6", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    const chunk = "x".repeat(5_000);
    child.stdout.emit("data", Buffer.from(chunk));
    child.stdout.emit("data", Buffer.from(chunk));
    const tailMarker = "[TAIL]";
    child.stdout.emit("data", Buffer.from(tailMarker));

    const buffered = runner.getProcessOutput(processId)!;
    expect(buffered.length).toBeLessThanOrEqual(8 * 1024);
    expect(buffered.endsWith(tailMarker)).toBe(true);

    child.emit("close", 0);
    await promise;
  });

  it("emits process:output immediately on the first chunk, then throttles rapid follow-up chunks", async () => {
    const child = new FakeChildProcess(222);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-7", stage: "executor", runtime: "claude-code" } }),
    );

    child.stdout.emit("data", Buffer.from("first"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
    expect(emitter.emitProcessOutput).toHaveBeenCalledWith("run-7", expect.any(String), "first");

    child.stdout.emit("data", Buffer.from("second, too soon"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    child.emit("close", 0);
    await promise;
  });

  it("emits another chunk once the throttle window has elapsed", async () => {
    const child = new FakeChildProcess(333);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-8", stage: "executor", runtime: "claude-code" } }),
    );

    child.stdout.emit("data", Buffer.from("first"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    await new Promise((r) => setTimeout(r, 300));

    child.stdout.emit("data", Buffer.from("later"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);
    expect(emitter.emitProcessOutput).toHaveBeenLastCalledWith("run-8", expect.any(String), "later");

    child.emit("close", 0);
    await promise;
  }, 2000);

  it("slices an oversized chunk down to the last 500 characters before emitting", async () => {
    const child = new FakeChildProcess(444);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-9", stage: "executor", runtime: "claude-code" } }),
    );

    const big = "a".repeat(600) + "[END]";
    child.stdout.emit("data", Buffer.from(big));

    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
    const [, , emittedChunk] = emitter.emitProcessOutput.mock.calls[0]!;
    expect(emittedChunk).toHaveLength(500);
    expect(emittedChunk.endsWith("[END]")).toBe(true);

    child.emit("close", 0);
    await promise;
  });

  it("does not attempt to emit output when no emitter is configured", async () => {
    const child = new FakeChildProcess(555);
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-10", stage: "executor", runtime: "claude-code" } }),
    );

    expect(() => child.stdout.emit("data", Buffer.from("no emitter configured"))).not.toThrow();

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner — timeout handling", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });

  it("sends SIGTERM on timeout, then SIGKILL after the grace period if still not killed", async () => {
    const child = new FakeChildProcess(666);
    mockSpawn.mockReturnValue(child as never);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions({ timeoutMs: 1_000 }));
    const rejection = expect(promise).rejects.toThrow(AgentTimeoutError);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await rejection;
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ timeoutMs: 1_000 }),
      "Process timed out",
    );
  });

  it("does not send SIGKILL if the child reports killed=true before the grace period elapses", async () => {
    const child = new FakeChildProcess(777);
    mockSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions({ timeoutMs: 1_000 }));
    const rejection = expect(promise).rejects.toThrow(AgentTimeoutError);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.killed = true;

    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await rejection;
  });

  it("still runs manifest/emitter cleanup for a process that times out", async () => {
    const child = new FakeChildProcess(888);
    mockSpawn.mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({
        timeoutMs: 1_000,
        context: { runId: "run-11", stage: "executor", runtime: "claude-code" },
      }),
    );
    const rejection = expect(promise).rejects.toThrow(AgentTimeoutError);
    const processId = runner.getActiveProcesses()[0]!.id;

    await vi.advanceTimersByTimeAsync(1_000);
    child.emit("close", 143);
    await rejection;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    const manifest = JSON.parse(readFileSync(join(spoolDir, `${processId}.json`), "utf-8"));
    expect(manifest.exitCode).toBe(143);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-11",
      processId,
      "executor",
      "claude-code",
      143,
      expect.any(Number),
    );
  });
});

describe("ProcessRunner.getProcessOutput()", () => {
  it("returns null when neither an active process nor a log file exists", () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("no-such-id")).toBeNull();
  });

  it("reads the tail of the log file from disk for a non-active, completed process", () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, spoolDir);
    const content = "y".repeat(9_000) + "[TAIL]";
    writeFileSync(join(spoolDir, "proc-done.log"), content);

    const output = runner.getProcessOutput("proc-done")!;
    expect(output.length).toBeLessThanOrEqual(8 * 1024);
    expect(output.endsWith("[TAIL]")).toBe(true);
  });

  it("returns null when the log file exists but cannot be read", () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, spoolDir);
    // A directory in place of the expected log file forces an EISDIR on read.
    mkdirSync(join(spoolDir, "proc-broken.log"));

    expect(runner.getProcessOutput("proc-broken")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans()", () => {
  it("returns silently when the spool directory cannot be read", () => {
    const missingDir = join(spoolDir, "does-not-exist");
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, missingDir);
    rmSync(missingDir, { recursive: true, force: true });

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("skips manifests that are already marked completed", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    writeFileSync(
      join(spoolDir, "done-proc.json"),
      JSON.stringify({
        id: "done-proc",
        pid: 1,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done-proc.log"),
        completedAt: new Date().toISOString(),
      }),
    );

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("logs a warning and continues when a manifest file is malformed JSON", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "corrupt.json"), "{ not valid json");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "corrupt.json" }),
      "Failed to process manifest",
    );
  });

  it("stringifies a non-Error value thrown while processing a manifest file", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "weird.json"), JSON.stringify({ id: "weird" }));

    mockReadFileSync.mockImplementationOnce(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "a non-Error thrown value";
    });

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "weird.json", error: "a non-Error thrown value" }),
      "Failed to process manifest",
    );
  });

  it("marks a dead orphan's manifest as crashed with exit code -1", () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });

    writeFileSync(
      join(spoolDir, "dead-proc.json"),
      JSON.stringify({
        id: "dead-proc",
        pid: 99999,
        command: "x",
        args: [],
        runId: "r1",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead-proc.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-proc", pid: 99999 }),
      "Orphaned agent process is dead, marking crashed",
    );
    const manifest = JSON.parse(readFileSync(join(spoolDir, "dead-proc.json"), "utf-8"));
    expect(manifest.crashed).toBe(true);
    expect(manifest.exitCode).toBe(-1);
    expect(manifest.completedAt).toBeDefined();
    expect(runner.getActiveProcesses()).toHaveLength(0);

    killSpy.mockRestore();
  });

  it("rehydrates an alive orphan into active processes and starts tailing its log", () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);

    let capturedListener: (() => void) | undefined;
    const closeSpy = vi.fn();
    mockWatch.mockImplementation((_path, listener) => {
      capturedListener = listener as () => void;
      return { close: closeSpy } as never;
    });

    const logPath = join(spoolDir, "alive-proc.log");
    writeFileSync(logPath, "existing output\n");
    writeFileSync(
      join(spoolDir, "alive-proc.json"),
      JSON.stringify({
        id: "alive-proc",
        pid: 12345,
        command: "claude",
        args: [],
        runId: "run-alive",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "alive-proc", pid: 12345 }),
      "Rehydrating orphaned agent process",
    );
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-alive",
      "alive-proc",
      "executor",
      "claude-code",
      "claude",
    );
    expect(runner.getProcessOutput("alive-proc")).toBe("existing output\n");
    expect(mockWatch).toHaveBeenCalled();
    expect(capturedListener).toBeTypeOf("function");

    killSpy.mockRestore();
  });

  it("rehydrates an alive orphan with an empty rolling buffer when its log file does not exist yet", () => {
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    mockWatch.mockImplementation(() => ({ close: vi.fn() }) as never);

    const logPath = join(spoolDir, "no-log-yet.log");
    // Intentionally do not create logPath — simulates rehydrating before the
    // orphaned process has written anything to disk.
    writeFileSync(
      join(spoolDir, "no-log-yet.json"),
      JSON.stringify({
        id: "no-log-yet",
        pid: 24680,
        command: "claude",
        args: [],
        runId: "run-nolog",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    expect(runner.getProcessOutput("no-log-yet")).toBe("");
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-nolog",
      "no-log-yet",
      "executor",
      "claude-code",
      "claude",
    );

    killSpy.mockRestore();
  });

  describe("tailLogForOrphan() behavior (via an alive rehydrated orphan)", () => {
    function rehydrateAliveOrphan() {
      const logger = makeMockLogger();
      const emitter = makeMockEmitter();
      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

      let alive = true;
      const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
        if (!alive) throw new Error("ESRCH");
        return true as never;
      });

      let capturedListener: (() => void) | undefined;
      const closeSpy = vi.fn();
      mockWatch.mockImplementation((_path, listener) => {
        capturedListener = listener as () => void;
        return { close: closeSpy } as never;
      });

      const logPath = join(spoolDir, "tail-proc.log");
      writeFileSync(logPath, "start\n");
      writeFileSync(
        join(spoolDir, "tail-proc.json"),
        JSON.stringify({
          id: "tail-proc",
          pid: 55555,
          command: "claude",
          args: [],
          runId: "run-tail",
          stage: "executor",
          runtime: "claude-code",
          startedAt: new Date().toISOString(),
          logFile: logPath,
        }),
      );

      runner.rehydrateOrphans();

      return {
        runner,
        logger,
        emitter,
        logPath,
        closeSpy,
        killSpy,
        setAlive: (v: boolean) => {
          alive = v;
        },
        fireWatcher: () => capturedListener?.(),
      };
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    it("appends newly written content to the rolling buffer when the watcher fires", () => {
      const { runner, logPath, fireWatcher, killSpy } = rehydrateAliveOrphan();

      writeFileSync(logPath, "more output", { flag: "a" });
      fireWatcher();

      expect(runner.getProcessOutput("tail-proc")).toBe("start\nmore output");
      killSpy.mockRestore();
    });

    it("silently ignores a read error from the watcher callback (e.g. log file removed)", () => {
      const { runner, logPath, fireWatcher, killSpy } = rehydrateAliveOrphan();

      rmSync(logPath);

      expect(() => fireWatcher()).not.toThrow();
      // Buffer is unchanged since the read failed before any append.
      expect(runner.getProcessOutput("tail-proc")).toBe("start\n");
      killSpy.mockRestore();
    });

    it("closes the watcher and stops updating once the entry has been removed", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { runner, closeSpy, fireWatcher, setAlive, killSpy } = rehydrateAliveOrphan();

      setAlive(false);
      vi.advanceTimersByTime(5_000);
      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(closeSpy).toHaveBeenCalled();

      closeSpy.mockClear();
      fireWatcher();
      expect(closeSpy).toHaveBeenCalled();

      killSpy.mockRestore();
    });

    it("finalizes the orphan once the poll interval detects the process has died", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { runner, emitter, logger, logPath, setAlive, killSpy } = rehydrateAliveOrphan();

      setAlive(false);
      vi.advanceTimersByTime(5_000);

      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
        "run-tail",
        "tail-proc",
        "executor",
        "claude-code",
        -1,
        expect.any(Number),
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ processId: "tail-proc" }),
        "Orphaned process has exited",
      );

      const manifest = JSON.parse(readFileSync(join(spoolDir, "tail-proc.json"), "utf-8"));
      expect(manifest.exitCode).toBe(-1);
      expect(manifest.completedAt).toBeDefined();
      expect(existsSync(logPath)).toBe(true);

      killSpy.mockRestore();
    });

    it("still removes the active process and notifies the emitter when the manifest file is missing at finalize time", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { runner, emitter, setAlive, killSpy } = rehydrateAliveOrphan();

      rmSync(join(spoolDir, "tail-proc.json"));
      setAlive(false);
      vi.advanceTimersByTime(5_000);

      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
        "run-tail",
        "tail-proc",
        "executor",
        "claude-code",
        -1,
        expect.any(Number),
      );

      killSpy.mockRestore();
    });

    it("keeps polling without finalizing while the process is still alive", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { runner, emitter, killSpy } = rehydrateAliveOrphan();

      vi.advanceTimersByTime(5_000);
      vi.advanceTimersByTime(5_000);

      expect(runner.getActiveProcesses()).toHaveLength(1);
      expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();

      killSpy.mockRestore();
    });

    it("falls back to pid 0 and no-ops a second finalize when a stale poll interval outlives the active entry", () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const { runner, emitter, setAlive, killSpy } = rehydrateAliveOrphan();

      // Rehydrating the same still-alive orphan again starts a second
      // watcher/poll-interval for the same processId, while the first
      // interval (now stale, since the map entry it reads will be replaced)
      // keeps running.
      runner.rehydrateOrphans();

      setAlive(false);
      vi.advanceTimersByTime(5_000);

      // The first interval's finalize removes the entry and reports
      // completion; the second (stale) interval's finalize reads pid 0 (via
      // the `?? 0` fallback, since the entry is already gone) and is a
      // silent no-op.
      expect(emitter.emitProcessCompleted).toHaveBeenCalledTimes(1);
      expect(killSpy).toHaveBeenCalledWith(0, 0);
      expect(runner.getActiveProcesses()).toHaveLength(0);

      killSpy.mockRestore();
    });
  });
});
