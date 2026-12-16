import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

// ── Mock node:fs and node:child_process so no real process or disk I/O ever
// happens. ProcessRunner is exercised purely against these doubles. ────────

vi.mock("node:fs", () => ({
  mkdirSync: vi.fn(),
  createWriteStream: vi.fn(() => ({ write: vi.fn(), end: vi.fn() })),
  readFileSync: vi.fn(),
  readdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  existsSync: vi.fn(),
  watch: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  spawn: vi.fn(),
}));

import * as fsMod from "node:fs";
import { spawn } from "node:child_process";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

const mockedFs = vi.mocked(fsMod, true);
const mockedSpawn = vi.mocked(spawn);

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = { write: vi.fn(), end: vi.fn() };
  pid = 4242;
  killed = false;
  kill = vi.fn((_signal?: string) => {
    this.killed = true;
    return true;
  });
}

function makeEmitter() {
  return {
    emitProcessStarted: vi.fn(),
    emitProcessOutput: vi.fn(),
    emitProcessCompleted: vi.fn(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedFs.existsSync.mockReturnValue(false);
  mockedFs.readFileSync.mockImplementation(() => {
    throw new Error("ENOENT");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ProcessRunner — construction", () => {
  it("ensures the spool directory exists via mkdirSync({ recursive: true })", () => {
    new ProcessRunner("mock", makeMockLogger() as never);
    expect(mockedFs.mkdirSync).toHaveBeenCalledWith(expect.any(String), { recursive: true });
  });
});

describe("ProcessRunner — mock mode", () => {
  it("throws when execute() is called without a mock handler configured", async () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never);

    await expect(
      runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    const fakeResult = { stdout: "hi", stderr: "", exitCode: 0, durationMs: 1, timedOut: false };
    const handler = vi.fn().mockResolvedValue(fakeResult);
    runner.setMockHandler(handler);

    const options: ProcessSpawnOptions = { command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 };
    const result = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(result).toBe(fakeResult);
    expect(mockedSpawn).not.toHaveBeenCalled();
  });
});

describe("ProcessRunner — real mode: successful execution", () => {
  it("resolves with stdout/stderr/exitCode/durationMs on a clean exit", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({
      command: "echo",
      args: ["hello"],
      cwd: "/tmp",
      timeoutMs: 60_000,
    });

    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("warn"));
    child.emit("close", 0);

    const result = await promise;
    expect(result).toEqual({
      stdout: "hello world",
      stderr: "warn",
      exitCode: 0,
      durationMs: expect.any(Number),
      timedOut: false,
    });
  });

  it("passes cwd, merged env, and stdio pipes to spawn", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({
      command: "mycmd",
      args: ["--flag"],
      cwd: "/work",
      env: { FOO: "bar" },
      timeoutMs: 60_000,
    });
    child.emit("close", 0);
    await promise;

    expect(mockedSpawn).toHaveBeenCalledWith(
      "mycmd",
      ["--flag"],
      expect.objectContaining({
        cwd: "/work",
        env: expect.objectContaining({ FOO: "bar" }),
        stdio: ["pipe", "pipe", "pipe"],
      }),
    );
  });

  it("writes stdinData and ends stdin when provided", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({
      command: "cat",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      stdinData: "the input",
    });
    child.emit("close", 0);
    await promise;

    expect(child.stdin.write).toHaveBeenCalledWith("the input");
    expect(child.stdin.end).toHaveBeenCalled();
  });

  it("ends stdin without writing when no stdinData is given", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "cat", args: [], cwd: "/tmp", timeoutMs: 60_000 });
    child.emit("close", 0);
    await promise;

    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(child.stdin.end).toHaveBeenCalled();
  });

  it("defaults exitCode to 1 when close is emitted with a null code", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 60_000 });
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("resolves with a non-zero exit code without rejecting when not timed out", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 60_000 });
    child.emit("close", 17);

    const result = await promise;
    expect(result.exitCode).toBe(17);
    expect(result.timedOut).toBe(false);
  });
});

describe("ProcessRunner — real mode: error handling", () => {
  it("rejects with the spawn error when the child process emits 'error'", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "nope", args: [], cwd: "/tmp", timeoutMs: 60_000 });
    const err = new Error("spawn ENOENT");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("spawn ENOENT");
  });

  it("cleans up the tracked process (manifest + active map) when a tracked process emits 'error'", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, "/spool");

    const promise = runner.execute({
      command: "nope",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    expect(runner.getActiveProcesses()).toHaveLength(1);

    child.emit("error", new Error("spawn ENOENT"));
    await expect(promise).rejects.toThrow("spawn ENOENT");

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      expect.any(String),
      "planner",
      "claude-code",
      -1,
      expect.any(Number),
    );
  });
});

describe("ProcessRunner — real mode: timeout handling", () => {
  it("rejects with AgentTimeoutError and sends SIGTERM when the timeout elapses", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never);

    const promise = runner.execute({
      command: "slow",
      args: [],
      cwd: "/tmp",
      timeoutMs: 1000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    child.emit("close", null);

    await expect(promise).rejects.toThrow(AgentTimeoutError);
    await expect(promise).rejects.toThrow(/claude-code\/executor/);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ command: "slow", timeoutMs: 1000 }),
      "Process timed out",
    );
  });

  it("escalates to SIGKILL 5s after SIGTERM if the process has not exited", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    // Simulate a process that ignores SIGTERM (kill() leaves killed=false).
    child.kill = vi.fn().mockReturnValue(true);
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "stubborn", args: [], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenNthCalledWith(1, "SIGTERM");

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenNthCalledWith(2, "SIGKILL");

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("does not escalate to SIGKILL if the process has already exited (killed=true)", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "slow", args: [], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    // Our fake kill() sets killed=true synchronously, simulating a process
    // that terminates immediately on SIGTERM.
    expect(child.killed).toBe(true);

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledTimes(1);

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("clears the timeout and does not reject with AgentTimeoutError when the process closes before the timeout", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({ command: "fast", args: [], cwd: "/tmp", timeoutMs: 60_000 });
    child.emit("close", 0);
    const result = await promise;
    expect(result.timedOut).toBe(false);

    // Advancing time well past the timeout must not cause any further kill() calls.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(child.kill).not.toHaveBeenCalled();
  });
});

describe("ProcessRunner — context tracking (manifest + emitter + active processes)", () => {
  it("writes a manifest, tracks the process, and emits process:started when context is provided", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, "/spool");

    const promise = runner.execute({
      command: "agent-cli",
      args: ["run"],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-9", stage: "planner", runtime: "claude-code" },
    });

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-9",
      expect.any(String),
      "planner",
      "claude-code",
      "agent-cli",
    );
    expect(mockedFs.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining(".json"),
      expect.stringContaining('"runId": "run-9"'),
    );

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ runId: "run-9", stage: "planner", runtime: "claude-code" });

    child.emit("close", 0);
    await promise;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-9",
      expect.any(String),
      "planner",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("does not track an active process or write a manifest when no context is given", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never);

    const promise = runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 60_000 });

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();

    child.emit("close", 0);
    await promise;

    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
  });

  it("does not track the process when context is given but child.pid is falsy", async () => {
    const child = new FakeChildProcess();
    child.pid = 0;
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never);

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();

    child.emit("close", 0);
    await promise;
  });

  it("writes stdout/stderr chunks to the per-process log stream when tracked", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const writeSpy = vi.fn();
    mockedFs.createWriteStream.mockReturnValue({ write: writeSpy, end: vi.fn() } as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    const promise = runner.execute({
      command: "agent-cli",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    child.stdout.emit("data", Buffer.from("out-chunk"));
    child.stderr.emit("data", Buffer.from("err-chunk"));
    expect(writeSpy).toHaveBeenCalledTimes(2);

    child.emit("close", 0);
    await promise;
  });

  it("emits process:output via appendToBuffer and truncates chunks over 500 chars", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never);

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    const longChunk = "A".repeat(600);
    child.stdout.emit("data", Buffer.from(longChunk));

    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
    const [, , emittedChunk] = emitter.emitProcessOutput.mock.calls[0]!;
    expect((emittedChunk as string).length).toBe(500);
    expect(emittedChunk).toBe(longChunk.slice(-500));

    child.emit("close", 0);
    await promise;
  });

  it("writeFileSync failure during cleanup (manifest update) is swallowed (best-effort)", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    // readFileSync throws by default (beforeEach), so the manifest-update
    // try/catch in cleanupProcess should swallow the error gracefully.
    child.emit("close", 0);
    await expect(promise).resolves.toMatchObject({ exitCode: 0 });
  });
});

describe("ProcessRunner — appendToBuffer throttling", () => {
  it("throttles process:output emission within OUTPUT_THROTTLE_MS (250ms)", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never);

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    child.stdout.emit("data", Buffer.from("first"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    // Within the throttle window: no new emission.
    vi.advanceTimersByTime(100);
    child.stdout.emit("data", Buffer.from("second"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    // Past the throttle window: emits again.
    vi.advanceTimersByTime(200);
    child.stdout.emit("data", Buffer.from("third"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);

    child.emit("close", 0);
    await promise;
  });

  it("keeps the rolling buffer capped at ROLLING_BUFFER_MAX (8KB) via getProcessOutput", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    const big = "B".repeat(9 * 1024);
    child.stdout.emit("data", Buffer.from(big));

    const active = runner.getActiveProcesses();
    const output = runner.getProcessOutput(active[0]!.id);
    expect(output).not.toBeNull();
    expect(output!.length).toBeLessThanOrEqual(8 * 1024);

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner.getActiveProcesses", () => {
  it("returns [] when there are no active processes", () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    expect(runner.getActiveProcesses()).toEqual([]);
  });

  it("computes elapsedMs relative to startedAt", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    vi.setSystemTime(new Date("2026-01-01T00:00:05.000Z"));
    const active = runner.getActiveProcesses();
    expect(active[0]!.elapsedMs).toBe(5000);

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner.getProcessOutput", () => {
  it("returns the in-memory rollingBuffer for an active process", async () => {
    const child = new FakeChildProcess();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 60_000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    child.stdout.emit("data", Buffer.from("live output"));
    const active = runner.getActiveProcesses();
    expect(runner.getProcessOutput(active[0]!.id)).toBe("live output");

    child.emit("close", 0);
    await promise;
  });

  it("falls back to reading the spooled log file for a completed/unknown process", () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readFileSync.mockReturnValue("log file contents");
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    const output = runner.getProcessOutput("some-process-id");

    expect(output).toBe("log file contents");
    expect(mockedFs.existsSync).toHaveBeenCalledWith(
      expect.stringContaining("some-process-id.log"),
    );
  });

  it("returns null when the log file does not exist", () => {
    mockedFs.existsSync.mockReturnValue(false);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    expect(runner.getProcessOutput("missing-process")).toBeNull();
  });

  it("returns null when reading the log file throws", () => {
    mockedFs.existsSync.mockReturnValue(true);
    mockedFs.readFileSync.mockImplementation(() => {
      throw new Error("read failure");
    });
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    expect(runner.getProcessOutput("broken-process")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("returns early (no throw) when readdirSync fails", () => {
    mockedFs.readdirSync.mockImplementation(() => {
      throw new Error("spool dir missing");
    });
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that are already marked completed", () => {
    mockedFs.readdirSync.mockReturnValue(["done.json"] as never);
    mockedFs.readFileSync.mockReturnValue(
      JSON.stringify({ id: "done", pid: 1, completedAt: "2026-01-01T00:00:00.000Z" }),
    );
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never);

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("logs a warning and ignores a manifest file with invalid JSON", () => {
    mockedFs.readdirSync.mockReturnValue(["broken.json"] as never);
    mockedFs.readFileSync.mockReturnValue("{not json");
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: expect.any(String) }),
      "Failed to process manifest",
    );
  });

  it("logs error: String(err) when reading a manifest file throws a non-Error value", () => {
    mockedFs.readdirSync.mockReturnValue(["weird.json"] as never);
    mockedFs.readFileSync.mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "a non-Error manifest read failure";
    });
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "weird.json", error: "a non-Error manifest read failure" }),
      "Failed to process manifest",
    );
  });

  it("ignores non-.json files in the spool directory", () => {
    mockedFs.readdirSync.mockReturnValue(["notes.txt", "proc.log"] as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never);

    runner.rehydrateOrphans();

    expect(mockedFs.readFileSync).not.toHaveBeenCalled();
  });

  it("marks a dead orphan (process.kill throws ESRCH) as crashed and rewrites the manifest", () => {
    mockedFs.readdirSync.mockReturnValue(["dead.json"] as never);
    const manifest = {
      id: "dead",
      pid: 999_999,
      command: "x",
      args: [],
      runId: "run-1",
      stage: "planner",
      runtime: "claude-code",
      startedAt: "2026-01-01T00:00:00.000Z",
      logFile: "/spool/dead.log",
    };
    mockedFs.readFileSync.mockReturnValue(JSON.stringify(manifest));
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH: no such process");
    });
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never);

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead", pid: 999_999 }),
      "Orphaned agent process is dead, marking crashed",
    );
    expect(mockedFs.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining("dead.json"),
      expect.stringContaining('"crashed": true'),
    );
    expect(runner.getActiveProcesses()).toHaveLength(0);

    killSpy.mockRestore();
  });

  it("rehydrates a live orphan: tracks it, emits process:started, and seeds rollingBuffer from the log tail", () => {
    mockedFs.readdirSync.mockReturnValue(["alive.json"] as never);
    const manifest = {
      id: "alive",
      pid: 123,
      command: "agent-cli",
      args: ["run"],
      runId: "run-5",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2026-01-01T00:00:00.000Z",
      logFile: "/spool/alive.log",
    };
    mockedFs.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("alive.json")) return JSON.stringify(manifest);
      if (String(path).endsWith("alive.log")) return "previously logged output";
      throw new Error("ENOENT");
    });
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const watchHandle = { close: vi.fn() };
    mockedFs.watch.mockReturnValue(watchHandle as never);
    const emitter = makeEmitter();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, "/spool");

    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "alive", pid: 123 }),
      "Rehydrating orphaned agent process",
    );
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-5",
      "alive",
      "executor",
      "claude-code",
      "agent-cli",
    );
    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(runner.getProcessOutput("alive")).toBe("previously logged output");

    killSpy.mockRestore();
  });

  it("seeds an empty rollingBuffer when the orphan's log file cannot be read yet", () => {
    mockedFs.readdirSync.mockReturnValue(["alive2.json"] as never);
    const manifest = {
      id: "alive2",
      pid: 124,
      command: "agent-cli",
      args: [],
      runId: "run-6",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2026-01-01T00:00:00.000Z",
      logFile: "/spool/alive2.log",
    };
    mockedFs.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("alive2.json")) return JSON.stringify(manifest);
      throw new Error("ENOENT: log not created yet");
    });
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    mockedFs.watch.mockReturnValue({ close: vi.fn() } as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    runner.rehydrateOrphans();

    expect(runner.getProcessOutput("alive2")).toBe("");

    killSpy.mockRestore();
  });
});

describe("ProcessRunner — orphan tailing and finalization (private methods)", () => {
  // tailLogForOrphan / finalizeOrphan are private; we reach them exclusively
  // through rehydrateOrphans() for a live orphan, then drive the fs.watch
  // callback and the liveness-poll setInterval directly.
  function rehydrateOneLiveOrphan(opts: { emitter?: ReturnType<typeof makeEmitter> } = {}) {
    mockedFs.readdirSync.mockReturnValue(["alive.json"] as never);
    const manifest = {
      id: "alive",
      pid: 777,
      command: "agent-cli",
      args: [],
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2026-01-01T00:00:00.000Z",
      logFile: "/spool/alive.log",
    };

    let logContent = "initial";
    mockedFs.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("alive.json")) return JSON.stringify(manifest);
      if (String(path).endsWith("alive.log")) return logContent;
      throw new Error("ENOENT");
    });

    let watchCallback: (() => void) | undefined;
    mockedFs.watch.mockImplementation((_path: unknown, cb: unknown) => {
      watchCallback = cb as () => void;
      return { close: vi.fn() } as never;
    });

    let alive = true;
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      if (!alive) throw new Error("ESRCH");
      return true as never;
    });

    const emitter = opts.emitter ?? makeEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, "/spool");
    runner.rehydrateOrphans();

    return {
      runner,
      emitter,
      killSpy,
      setLogContent: (content: string) => {
        logContent = content;
      },
      setAlive: (v: boolean) => {
        alive = v;
      },
      triggerWatch: () => watchCallback?.(),
    };
  }

  it("appends newly-appeared log content to the rolling buffer when the watcher fires", () => {
    const { runner, setLogContent, triggerWatch, killSpy } = rehydrateOneLiveOrphan();

    setLogContent("initialMORE");
    triggerWatch();

    expect(runner.getProcessOutput("alive")).toBe("initialMORE");
    killSpy.mockRestore();
  });

  it("ignores a watch callback firing when there is nothing new to read (content unchanged)", () => {
    const { runner, triggerWatch, killSpy } = rehydrateOneLiveOrphan();

    triggerWatch();

    expect(runner.getProcessOutput("alive")).toBe("initial");
    killSpy.mockRestore();
  });

  it("closes the watcher and returns without throwing once the entry has been removed", () => {
    mockedFs.readdirSync.mockReturnValue(["alive.json"] as never);
    const manifest = {
      id: "alive",
      pid: 777,
      command: "agent-cli",
      args: [],
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2026-01-01T00:00:00.000Z",
      logFile: "/spool/alive.log",
    };
    mockedFs.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("alive.json")) return JSON.stringify(manifest);
      throw new Error("ENOENT");
    });
    const closeSpy = vi.fn();
    let watchCallback: (() => void) | undefined;
    mockedFs.watch.mockImplementation((_path: unknown, cb: unknown) => {
      watchCallback = cb as () => void;
      return { close: closeSpy } as never;
    });
    const killSpy = vi.spyOn(process, "kill").mockReturnValue(true as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");
    runner.rehydrateOrphans();

    // Force-finalize by invoking the private finalizeOrphan to simulate the
    // process having already exited and been cleaned up.
    (runner as unknown as { finalizeOrphan: (id: string) => void }).finalizeOrphan("alive");
    expect(runner.getActiveProcesses()).toHaveLength(0);

    expect(() => watchCallback?.()).not.toThrow();
    expect(closeSpy).toHaveBeenCalled();

    killSpy.mockRestore();
  });

  it("swallows a read error inside the watch callback without throwing", () => {
    mockedFs.readdirSync.mockReturnValue(["alive.json"] as never);
    const manifest = {
      id: "alive",
      pid: 777,
      command: "agent-cli",
      args: [],
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2026-01-01T00:00:00.000Z",
      logFile: "/spool/alive.log",
    };
    let readCount = 0;
    mockedFs.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("alive.json")) return JSON.stringify(manifest);
      readCount += 1;
      if (readCount === 1) return "seed";
      throw new Error("read failure on tail");
    });
    let watchCallback: (() => void) | undefined;
    mockedFs.watch.mockImplementation((_path: unknown, cb: unknown) => {
      watchCallback = cb as () => void;
      return { close: vi.fn() } as never;
    });
    const killSpy = vi.spyOn(process, "kill").mockReturnValue(true as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");
    runner.rehydrateOrphans();

    expect(() => watchCallback?.()).not.toThrow();
    killSpy.mockRestore();
  });

  it("finalizes the orphan (clears interval, closes watcher, emits process:completed) once the process exits", () => {
    vi.useFakeTimers();
    const { runner, emitter, setAlive } = rehydrateOneLiveOrphan();

    setAlive(false);
    vi.advanceTimersByTime(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      "alive",
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
  });

  it("finalizeOrphan is a no-op when called for an entry that is no longer tracked", () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    expect(() =>
      (runner as unknown as { finalizeOrphan: (id: string) => void }).finalizeOrphan("unknown-id"),
    ).not.toThrow();
  });

  it("falls back to pid 0 in the liveness poll when the tracked entry has already been removed", () => {
    vi.useFakeTimers();
    const { runner, killSpy } = rehydrateOneLiveOrphan();

    // Simulate the entry disappearing between poll ticks through some other
    // code path, without going through finalizeOrphan (which would also
    // clear the interval). The poll's `?.pid ?? 0` fallback must not throw.
    (runner as unknown as { activeProcesses: Map<string, unknown> }).activeProcesses.delete("alive");

    expect(() => vi.advanceTimersByTime(5_000)).not.toThrow();
    expect(killSpy).toHaveBeenCalledWith(0, 0);

    killSpy.mockRestore();
  });

  it("finalizeOrphan best-effort-swallows a manifest read/write failure", () => {
    vi.useFakeTimers();
    const { runner, setAlive } = rehydrateOneLiveOrphan();

    // Make the manifest unreadable only once finalizeOrphan goes to update it
    // (i.e. after rehydration has already read it successfully), so the
    // try/catch around the manifest rewrite is actually exercised.
    mockedFs.readFileSync.mockImplementation(() => {
      throw new Error("cannot read manifest");
    });

    setAlive(false);
    expect(() => vi.advanceTimersByTime(5_000)).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });
});
