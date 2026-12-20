import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

const spawnMock = vi.fn();
vi.mock("node:child_process", () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}));

const fsState = {
  mkdirSync: vi.fn(),
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  readdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  createWriteStream: vi.fn(),
  watch: vi.fn(),
};
vi.mock("node:fs", () => ({
  mkdirSync: (...a: unknown[]) => fsState.mkdirSync(...a),
  existsSync: (...a: unknown[]) => fsState.existsSync(...a),
  readFileSync: (...a: unknown[]) => fsState.readFileSync(...a),
  readdirSync: (...a: unknown[]) => fsState.readdirSync(...a),
  writeFileSync: (...a: unknown[]) => fsState.writeFileSync(...a),
  createWriteStream: (...a: unknown[]) => fsState.createWriteStream(...a),
  watch: (...a: unknown[]) => fsState.watch(...a),
}));

const { ProcessRunner } = await import("../../src/runtime/processRunner.js");
const { AgentTimeoutError } = await import("../../src/utils/errors.js");
type ProcessSpawnOptions = import("../../src/runtime/runnerTypes.js").ProcessSpawnOptions;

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

class FakeChild extends EventEmitter {
  pid = 4242;
  stdin = { write: vi.fn(), end: vi.fn() };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  kill = vi.fn((_sig?: string) => {
    // Does not flip `killed` automatically -- individual tests control this
    // to exercise both the "still alive after SIGTERM" and "already dead" paths.
  });
}

beforeEach(() => {
  spawnMock.mockReset();
  fsState.mkdirSync.mockReset();
  fsState.existsSync.mockReset().mockReturnValue(false);
  fsState.readFileSync.mockReset();
  fsState.readdirSync.mockReset();
  fsState.writeFileSync.mockReset();
  fsState.createWriteStream.mockReset().mockReturnValue({ write: vi.fn(), end: vi.fn() });
  fsState.watch.mockReset().mockReturnValue({ close: vi.fn() });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ProcessRunner constructor", () => {
  it("ensures the spool directory exists", () => {
    new ProcessRunner("mock", makeMockLogger() as never, undefined, "/spool");
    expect(fsState.mkdirSync).toHaveBeenCalledWith(expect.stringContaining("spool"), {
      recursive: true,
    });
  });
});

describe("execute (mock mode)", () => {
  it("throws when no mock handler is configured", async () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    await expect(
      runner.execute({ command: "x", args: [], cwd: "/", timeoutMs: 100 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    const handler = vi
      .fn()
      .mockResolvedValue({ stdout: "ok", stderr: "", exitCode: 0, durationMs: 1, timedOut: false });
    runner.setMockHandler(handler);
    const options: ProcessSpawnOptions = { command: "x", args: ["a"], cwd: "/work", timeoutMs: 100 };

    const result = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(result.stdout).toBe("ok");
  });
});

describe("getActiveProcesses / getProcessOutput (no active processes)", () => {
  it("returns an empty array when there are no active processes", () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    expect(runner.getActiveProcesses()).toEqual([]);
  });

  it("returns null when the process is not active and no log file exists", () => {
    fsState.existsSync.mockReturnValue(false);
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    expect(runner.getProcessOutput("missing")).toBeNull();
  });

  it("reads from the log file when the process is not active but a log exists", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.readFileSync.mockReturnValue("log content");
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    expect(runner.getProcessOutput("done-1")).toBe("log content");
  });

  it("returns null when reading an existing log file throws", () => {
    fsState.existsSync.mockReturnValue(true);
    fsState.readFileSync.mockImplementation(() => {
      throw new Error("boom");
    });
    const runner = new ProcessRunner("mock", makeMockLogger() as never);
    expect(runner.getProcessOutput("broken")).toBeNull();
  });
});

describe("execute (real mode)", () => {
  let child: FakeChild;

  beforeEach(() => {
    child = new FakeChild();
    spawnMock.mockReturnValue(child);
  });

  it("resolves with combined stdout/stderr and exitCode on a clean exit, with no context tracking", async () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    const promise = runner.execute({ command: "echo", args: ["hi"], cwd: "/work", timeoutMs: 5000 });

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
    expect(fsState.writeFileSync).not.toHaveBeenCalled();
  });

  it("writes stdinData to the child and closes stdin", async () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    const promise = runner.execute({
      command: "cat",
      args: [],
      cwd: "/work",
      timeoutMs: 5000,
      stdinData: "input",
    });
    child.emit("close", 0);
    await promise;

    expect(child.stdin.write).toHaveBeenCalledWith("input");
    expect(child.stdin.end).toHaveBeenCalled();
  });

  it("defaults a null exit code to 1", async () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    const promise = runner.execute({ command: "x", args: [], cwd: "/work", timeoutMs: 5000 });
    child.emit("close", null);
    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("tracks an active process, writes a manifest, and emits start/completion events when a context is given", async () => {
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, "/spool");
    const context = { runId: "run-1", stage: "executor", runtime: "claude-code" };
    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/work",
      timeoutMs: 5000,
      context,
    });

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      expect.any(String),
      "executor",
      "claude-code",
      "claude",
    );
    expect(fsState.writeFileSync).toHaveBeenCalled();
    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
      pid: child.pid,
    });

    child.emit("close", 0);
    await promise;

    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      expect.any(String),
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("persists the manifest with exitCode/durationMs on completion when the manifest is readable", async () => {
    const manifest = {
      id: "whatever",
      pid: child.pid,
      command: "claude",
      args: [],
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: "whatever.log",
    };
    fsState.readFileSync.mockReturnValue(JSON.stringify(manifest));
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");
    const context = { runId: "run-1", stage: "executor", runtime: "claude-code" };
    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/work",
      timeoutMs: 5000,
      context,
    });

    child.emit("close", 0);
    await promise;

    const updateCall = fsState.writeFileSync.mock.calls.find(([, body]: [string, string]) =>
      body.includes('"exitCode": 0'),
    );
    expect(updateCall).toBeDefined();
  });

  it("rejects with the raw error when the child process emits an error event (no context)", async () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    const promise = runner.execute({ command: "bad", args: [], cwd: "/work", timeoutMs: 5000 });
    const err = new Error("spawn failed");
    child.emit("error", err);
    await expect(promise).rejects.toBe(err);
  });

  it("cleans up the tracked process entry and emits completion with exitCode -1 on an error event", async () => {
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, "/spool");
    const context = { runId: "run-1", stage: "executor", runtime: "claude-code" };
    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/work",
      timeoutMs: 5000,
      context,
    });
    expect(runner.getActiveProcesses()).toHaveLength(1);

    const err = new Error("ENOENT");
    child.emit("error", err);

    await expect(promise).rejects.toBe(err);
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      expect.any(String),
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
  });

  it("kills the process and rejects with AgentTimeoutError on timeout, escalating to SIGKILL", async () => {
    vi.useFakeTimers();
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    const promise = runner.execute({ command: "slow", args: [], cwd: "/work", timeoutMs: 1000 });
    promise.catch(() => {});

    vi.advanceTimersByTime(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    vi.advanceTimersByTime(5000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await expect(promise).rejects.toBeInstanceOf(AgentTimeoutError);
  });

  it("does not escalate to SIGKILL if the child is already marked killed", async () => {
    vi.useFakeTimers();
    const runner = new ProcessRunner("real", makeMockLogger() as never);
    const promise = runner.execute({ command: "slow", args: [], cwd: "/work", timeoutMs: 1000 });
    promise.catch(() => {});

    vi.advanceTimersByTime(1000); // SIGTERM fires
    child.killed = true; // simulate the process having already exited
    vi.advanceTimersByTime(5000);

    expect(child.kill).toHaveBeenCalledTimes(1);
    child.emit("close", null);
    await expect(promise).rejects.toBeInstanceOf(AgentTimeoutError);
  });

  it("throttles output emission and truncates long chunks to the last 500 characters", async () => {
    vi.useFakeTimers();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, "/spool");
    const context = { runId: "run-1", stage: "executor", runtime: "claude-code" };
    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/work",
      timeoutMs: 60_000,
      context,
    });

    const longChunk = "x".repeat(600);
    child.stdout.emit("data", Buffer.from(longChunk));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
    expect(emitter.emitProcessOutput.mock.calls[0]![2]).toHaveLength(500);

    child.stdout.emit("data", Buffer.from("more")); // inside throttle window
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    child.stdout.emit("data", Buffer.from("later"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);

    child.emit("close", 0);
    await promise;
  });

  it("truncates the rolling buffer to the last ROLLING_BUFFER_MAX bytes", async () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");
    const context = { runId: "run-1", stage: "executor", runtime: "claude-code" };
    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/work",
      timeoutMs: 60_000,
      context,
    });

    child.stdout.emit("data", Buffer.from("a".repeat(9000)));
    const active = runner.getActiveProcesses();
    expect(runner.getProcessOutput(active[0]!.id)).toHaveLength(8192);

    child.emit("close", 0);
    await promise;
  });
});

describe("rehydrateOrphans", () => {
  it("returns silently when the spool directory cannot be read", () => {
    fsState.readdirSync.mockImplementation(() => {
      throw new Error("ENOENT");
    });
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("ignores non-JSON files in the spool directory", () => {
    fsState.readdirSync.mockReturnValue(["readme.txt"]);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");
    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(fsState.readFileSync).not.toHaveBeenCalled();
  });

  it("skips manifests that are already marked completed", () => {
    fsState.readdirSync.mockReturnValue(["a.json"]);
    fsState.readFileSync.mockReturnValue(
      JSON.stringify({
        id: "a",
        pid: 1,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: "x.log",
        completedAt: new Date().toISOString(),
      }),
    );
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, "/spool");

    runner.rehydrateOrphans();

    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("marks a dead orphan as crashed and persists the manifest", () => {
    fsState.readdirSync.mockReturnValue(["b.json"]);
    const manifest = {
      id: "b",
      pid: 9999,
      command: "x",
      args: [],
      runId: "r",
      stage: "s",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: "b.log",
    };
    fsState.readFileSync.mockReturnValue(JSON.stringify(manifest));
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, "/spool");

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "b", pid: 9999 }),
      "Orphaned agent process is dead, marking crashed",
    );
    expect(fsState.writeFileSync).toHaveBeenCalledWith(
      expect.stringContaining("b.json"),
      expect.stringContaining('"crashed": true'),
    );
    killSpy.mockRestore();
  });

  it("rehydrates a live orphan: registers it as active and emits a start event", () => {
    vi.useFakeTimers();
    fsState.readdirSync.mockReturnValue(["c.json"]);
    const manifest = {
      id: "c",
      pid: 1234,
      command: "claude",
      args: [],
      runId: "run-9",
      stage: "executor",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: "c.log",
    };
    fsState.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("c.json")) return JSON.stringify(manifest);
      return "existing log content";
    });
    vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const emitter = makeMockEmitter();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, "/spool");

    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "c", pid: 1234, stage: "executor" }),
      "Rehydrating orphaned agent process",
    );
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-9",
      "c",
      "executor",
      "claude-code",
      "claude",
    );
    expect(runner.getActiveProcesses()).toHaveLength(1);
    expect(runner.getProcessOutput("c")).toBe("existing log content");
  });

  it("appends new log content to the buffer when the watched log file grows", () => {
    fsState.readdirSync.mockReturnValue(["c.json"]);
    const manifest = {
      id: "c",
      pid: 1234,
      command: "claude",
      args: [],
      runId: "run-9",
      stage: "executor",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: "c.log",
    };
    let logContent = "existing log content";
    fsState.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("c.json")) return JSON.stringify(manifest);
      return logContent;
    });
    vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    runner.rehydrateOrphans();

    const watchCallback = fsState.watch.mock.calls[0]![1] as () => void;
    logContent = "existing log contentNEW DATA";
    watchCallback();

    expect(runner.getProcessOutput("c")).toBe("existing log contentNEW DATA");
  });

  it("closes the watcher without appending when the entry has already been removed", () => {
    fsState.readdirSync.mockReturnValue(["c.json"]);
    const manifest = {
      id: "c",
      pid: 1234,
      command: "claude",
      args: [],
      runId: "run-9",
      stage: "executor",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: "c.log",
    };
    fsState.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("c.json")) return JSON.stringify(manifest);
      return "existing log content";
    });
    vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const watcherClose = vi.fn();
    fsState.watch.mockReturnValue({ close: watcherClose });
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, "/spool");

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    // Remove the entry out from under the watcher (e.g. finalized through another path).
    runner.getActiveProcesses(); // sanity: still present before we drop it
    const watchCallback = fsState.watch.mock.calls[0]![1] as () => void;
    // Simulate the entry disappearing (as finalizeOrphan would do) then fire a late fs event.
    (runner as unknown as { activeProcesses: Map<string, unknown> }).activeProcesses.delete("c");
    watchCallback();

    expect(watcherClose).toHaveBeenCalled();
  });

  it("finalizes an orphan once polling detects the process has died", () => {
    vi.useFakeTimers();
    fsState.readdirSync.mockReturnValue(["c.json"]);
    const manifest = {
      id: "c",
      pid: 1234,
      command: "claude",
      args: [],
      runId: "run-9",
      stage: "executor",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: "c.log",
    };
    fsState.readFileSync.mockImplementation((path: unknown) => {
      if (String(path).endsWith("c.json")) return JSON.stringify(manifest);
      if (String(path).endsWith("c.log")) return "existing log content";
      return JSON.stringify(manifest);
    });
    const killSpy = vi
      .spyOn(process, "kill")
      .mockImplementationOnce(() => true as never) // liveness check during rehydrate
      .mockImplementation(() => {
        throw new Error("ESRCH"); // dead on the next poll
      });
    const watcherClose = vi.fn();
    fsState.watch.mockReturnValue({ close: watcherClose });
    const emitter = makeMockEmitter();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, "/spool");

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    vi.advanceTimersByTime(5_000);

    expect(watcherClose).toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-9",
      "c",
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      { processId: "c", pid: 1234 },
      "Orphaned process has exited",
    );
    killSpy.mockRestore();
  });

  it("logs a warning and continues when a manifest file is malformed", () => {
    fsState.readdirSync.mockReturnValue(["broken.json"]);
    fsState.readFileSync.mockReturnValue("{not valid json");
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, "/spool");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });
});
