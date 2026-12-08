import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { RunEventEmitter } from "../../src/api/runEventEmitter.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, watch: vi.fn() };
});

class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = { write: vi.fn(), end: vi.fn() };
  pid = 4242;
  killed = false;
  kill = vi.fn(() => {
    return true;
  });
}

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: "echo",
    args: ["hi"],
    cwd: "/tmp",
    timeoutMs: 1000,
    ...overrides,
  };
}

let spoolDir: string;

beforeEach(() => {
  spoolDir = mkdtempSync(join(tmpdir(), "processrunner-test-"));
  vi.mocked(spawn).mockReset();
  vi.mocked(watch).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  // Deliberately not rmSync-ing spoolDir here: ProcessRunner opens
  // createWriteStream handles asynchronously, and removing the directory
  // before a stream's queued "open"/"write" finishes produces spurious
  // uncaught ENOENT errors. Leftover unique mkdtemp dirs under the OS tmp
  // directory are harmless (same pattern tests/git/gitService.test.ts uses
  // for its bare repos).
  vi.restoreAllMocks();
});

describe("ProcessRunner construction", () => {
  it("creates the spool directory eagerly", () => {
    const nested = join(spoolDir, "nested", "spool");
    new ProcessRunner("real", makeLogger() as never, undefined, nested);
    expect(existsSync(nested)).toBe(true);
  });

  it("defaults to .foundry/processes under the cwd when no spoolDir is given", () => {
    const cwdBefore = process.cwd();
    process.chdir(spoolDir);
    try {
      new ProcessRunner("real", makeLogger() as never, undefined, undefined);
      expect(existsSync(join(spoolDir, ".foundry", "processes"))).toBe(true);
    } finally {
      process.chdir(cwdBefore);
    }
  });
});

describe("ProcessRunner mock mode", () => {
  it("throws when no mock handler has been configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    await expect(runner.execute(baseOptions())).rejects.toThrow(
      "Mock mode enabled but no mock handler configured",
    );
  });

  it("delegates to the configured mock handler and logs via debug", async () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const handlerResult = {
      stdout: "mocked",
      stderr: "",
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
    };
    const handler = vi.fn().mockResolvedValue(handlerResult);
    runner.setMockHandler(handler);

    const result = await runner.execute(baseOptions());

    expect(result).toBe(handlerResult);
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ command: "echo" }));
    expect(logger.debug).toHaveBeenCalled();
  });
});

describe("ProcessRunner real mode: executeReal basics", () => {
  let child: FakeChildProcess;

  beforeEach(() => {
    child = new FakeChildProcess();
    vi.mocked(spawn).mockReturnValue(child as never);
  });

  it("resolves with captured stdout/stderr and exitCode 0 on a clean close", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions());

    child.stdout.emit("data", Buffer.from("out-chunk"));
    child.stderr.emit("data", Buffer.from("err-chunk"));
    child.emit("close", 0);

    const result = await promise;
    expect(result.stdout).toBe("out-chunk");
    expect(result.stderr).toBe("err-chunk");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("resolves (does not reject) with the raw exit code when the process exits non-zero", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions());
    child.emit("close", 7);
    const result = await promise;
    expect(result.exitCode).toBe(7);
    expect(result.timedOut).toBe(false);
  });

  it("defaults a null close code to exit code 1", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions());
    child.emit("close", null);
    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("writes stdin data and closes stdin when stdinData is provided", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions({ stdinData: "hello child" }));
    expect(child.stdin.write).toHaveBeenCalledWith("hello child");
    expect(child.stdin.end).toHaveBeenCalled();
    child.emit("close", 0);
    await promise;
  });

  it("closes stdin without writing when no stdinData is given", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions());
    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(child.stdin.end).toHaveBeenCalled();
    child.emit("close", 0);
    await promise;
  });

  it("rejects with the underlying error when the child process errors out", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions());
    const err = new Error("ENOENT: spawn failed");
    child.emit("error", err);
    await expect(promise).rejects.toBe(err);
  });

  it("is a no-op (does not double-emit process:completed) if close fires again after an error already cleaned the process up", async () => {
    const emitter = new RunEventEmitter();
    const dashboardSpy = vi.fn();
    emitter.on("dashboard", dashboardSpy);
    const completedEvents = () =>
      dashboardSpy.mock.calls.filter(([e]) => e.type === "process:completed");
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-dbl", stage: "executor", runtime: "claude-code" } }),
    );
    child.emit("error", new Error("boom"));
    await expect(promise).rejects.toThrow("boom");
    expect(completedEvents()).toHaveLength(1);

    // A stray second "close" after the error already tore the entry down
    // must not emit a second process:completed (cleanupProcess early-returns
    // once the entry is gone).
    child.emit("close", 0);
    expect(completedEvents()).toHaveLength(1);
  });

  it("merges extra env vars into process.env for the spawned child", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions({ env: { FOO: "bar" } }));
    child.emit("close", 0);
    await promise;
    const spawnCall = vi.mocked(spawn).mock.calls[0]!;
    const opts = spawnCall[2] as { env: Record<string, string> };
    expect(opts.env.FOO).toBe("bar");
  });
});

describe("ProcessRunner real mode: timeout handling", () => {
  let child: FakeChildProcess;

  beforeEach(() => {
    child = new FakeChildProcess();
    vi.mocked(spawn).mockReturnValue(child as never);
    vi.useFakeTimers();
  });

  it("sends SIGTERM at timeoutMs, then SIGKILL after a further 5s if still not dead, and rejects with AgentTimeoutError once the process finally closes", async () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions({ timeoutMs: 1000 }));

    vi.advanceTimersByTime(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    vi.advanceTimersByTime(5000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", timeoutMs: 1000 }),
      "Process timed out",
    );
  });

  it("does not escalate to SIGKILL if the process is already marked killed before the grace period elapses", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions({ timeoutMs: 1000 }));

    vi.advanceTimersByTime(1000);
    expect(child.kill).toHaveBeenCalledTimes(1);
    child.killed = true;

    vi.advanceTimersByTime(5000);
    expect(child.kill).toHaveBeenCalledTimes(1);

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("labels the timeout error with runtime/stage (not the bare command) when context is provided", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(
      baseOptions({
        timeoutMs: 1000,
        context: { runId: "run-t", stage: "executor", runtime: "codex" },
      }),
    );

    vi.advanceTimersByTime(1000);
    child.emit("close", null);

    await expect(promise).rejects.toMatchObject({ agent: "codex/executor" });
  });

  it("clears the timeout and does not reject with AgentTimeoutError when the process closes before the deadline", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(baseOptions({ timeoutMs: 1000 }));
    child.emit("close", 0);
    const result = await promise;
    expect(result.timedOut).toBe(false);

    // Advancing time past the original deadline must not retroactively kill
    // or reject anything — the timer was cleared on close.
    vi.advanceTimersByTime(10_000);
    expect(child.kill).not.toHaveBeenCalled();
  });
});

describe("ProcessRunner real mode: process tracking, manifest, and events", () => {
  let child: FakeChildProcess;
  let emitter: RunEventEmitter;

  beforeEach(() => {
    child = new FakeChildProcess();
    vi.mocked(spawn).mockReturnValue(child as never);
    emitter = new RunEventEmitter();
  });

  it("tracks an active process, writes a manifest, and emits process:started when context + pid are present", async () => {
    const startedSpy = vi.fn();
    emitter.on("dashboard", startedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-1", stage: "executor", runtime: "claude-code" } }),
    );

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      pid: 4242,
      command: "echo",
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
    });

    const manifestPath = join(spoolDir, `${active[0]!.id}.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest).toMatchObject({
      pid: 4242,
      command: "echo",
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
    });

    expect(startedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:started", runId: "run-1", command: "echo" }),
    );

    child.emit("close", 0);
    await promise;
  });

  it("removes the process from active tracking and updates the manifest on close, emitting process:completed", async () => {
    const completedSpy = vi.fn();
    emitter.on("dashboard", completedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-2", stage: "executor", runtime: "codex" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    child.emit("close", 0);
    await promise;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    const manifestPath = join(spoolDir, `${processId}.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(0);
    expect(typeof manifest.durationMs).toBe("number");

    expect(completedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:completed", runId: "run-2", exitCode: 0 }),
    );
  });

  it("still cleans up and emits process:completed with exitCode -1 when the child errors instead of closing", async () => {
    const completedSpy = vi.fn();
    emitter.on("dashboard", completedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-3", stage: "executor", runtime: "cursor" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    child.emit("error", new Error("boom"));
    await expect(promise).rejects.toThrow("boom");

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(completedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:completed", runId: "run-3", exitCode: -1 }),
    );
    void processId;
  });

  it("still resolves and still emits process:completed if the manifest file is gone by the time the process closes", async () => {
    const completedSpy = vi.fn();
    emitter.on("dashboard", completedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-6", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;
    rmSync(join(spoolDir, `${processId}.json`));

    child.emit("close", 0);
    const result = await promise;

    expect(result.exitCode).toBe(0);
    expect(completedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:completed", runId: "run-6" }),
    );
  });

  it("does not track a process (no manifest, no events) when no context is provided", async () => {
    const startedSpy = vi.fn();
    emitter.on("dashboard", startedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(baseOptions());
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(startedSpy).not.toHaveBeenCalled();

    child.emit("close", 0);
    await promise;
  });

  it("forwards stdout/stderr chunks into the rolling buffer and emits throttled process:output events", async () => {
    vi.useFakeTimers();
    const outputSpy = vi.fn();
    emitter.on("dashboard", outputSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-4", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;
    const outputEvents = () =>
      outputSpy.mock.calls.filter(([e]) => e.type === "process:output");

    child.stdout.emit("data", Buffer.from("first chunk"));
    expect(outputEvents()).toHaveLength(1);
    expect(outputEvents()[0]![0]).toMatchObject({
      type: "process:output",
      processId,
      chunk: "first chunk",
    });

    // Within the throttle window: buffered but not re-emitted immediately.
    child.stdout.emit("data", Buffer.from("second chunk"));
    expect(outputEvents()).toHaveLength(1);
    expect(runner.getProcessOutput(processId)).toContain("second chunk");

    vi.advanceTimersByTime(300);
    child.stdout.emit("data", Buffer.from("third chunk"));
    expect(outputEvents()).toHaveLength(2);

    child.emit("close", 0);
    await promise;
  });

  it("still buffers output locally (just skips emitting) when no RunEventEmitter was supplied", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const promise = runner.execute(
      baseOptions({ context: { runId: "run-noemit", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    expect(() => child.stdout.emit("data", Buffer.from("quiet chunk"))).not.toThrow();
    expect(runner.getProcessOutput(processId)).toBe("quiet chunk");

    child.emit("close", 0);
    await promise;
  });

  it("truncates the rolling buffer to the last 8KB once it grows beyond the cap", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);
    const promise = runner.execute(
      baseOptions({ context: { runId: "run-5", stage: "executor", runtime: "claude-code" } }),
    );
    const processId = runner.getActiveProcesses()[0]!.id;

    const big = "x".repeat(9000);
    child.stdout.emit("data", Buffer.from(big));
    const buffered = runner.getProcessOutput(processId)!;
    expect(buffered.length).toBe(8 * 1024);
    expect(buffered.endsWith("x")).toBe(true);

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner.getProcessOutput", () => {
  it("returns null when there is no active entry and no log file on disk", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("nonexistent")).toBeNull();
  });

  it("reads and tails the log file from disk when the process is no longer active", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "abc.log"), "hello from disk");
    expect(runner.getProcessOutput("abc")).toBe("hello from disk");
  });

  it("tails only the last 8KB of a large log file read from disk", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const big = "y".repeat(9000);
    writeFileSync(join(spoolDir, "big.log"), big);
    const out = runner.getProcessOutput("big")!;
    expect(out.length).toBe(8 * 1024);
  });

  it("returns null when the log path exists but cannot be read as a file", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    mkdirSync(join(spoolDir, "dirid.log"));
    expect(runner.getProcessOutput("dirid")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  beforeEach(() => {
    vi.mocked(watch).mockImplementation(() => ({ close: vi.fn() }) as never);
  });

  it("returns without throwing when the spool directory cannot be read", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    rmSync(spoolDir, { recursive: true, force: true });
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that are already marked completed", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    writeFileSync(
      join(spoolDir, "done.json"),
      JSON.stringify({
        id: "done",
        pid: 1,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done.log"),
        completedAt: new Date().toISOString(),
      }),
    );
    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("stringifies a non-Error throw while processing a manifest instead of crashing", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    writeFileSync(
      join(spoolDir, "weird.json"),
      JSON.stringify({
        id: "weird",
        pid: 1,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "weird.log"),
      }),
    );
    const parseSpy = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
      throw "not an Error instance";
    });

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "weird.json", error: "not an Error instance" }),
      "Failed to process manifest",
    );
    parseSpy.mockRestore();
  });

  it("finalizeOrphan is a no-op when called for a process that isn't tracked (accessed directly for branch coverage of its early return)", () => {
    const emitter = new RunEventEmitter();
    const completedSpy = vi.fn();
    emitter.on("dashboard", completedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    expect(() =>
      (runner as never as { finalizeOrphan: (id: string) => void }).finalizeOrphan("ghost"),
    ).not.toThrow();
    expect(completedSpy).not.toHaveBeenCalled();
  });

  it("logs and continues past a malformed manifest file without crashing", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "broken.json"), "{not valid json");
    writeFileSync(
      join(spoolDir, "fine.json"),
      JSON.stringify({
        id: "fine",
        pid: process.pid,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "fine.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
    expect(runner.getActiveProcesses().map((p) => p.id)).toContain("fine");
  });

  it("rehydrates a still-alive orphan: logs, tracks it, loads existing log content, and emits process:started", () => {
    const emitter = new RunEventEmitter();
    const startedSpy = vi.fn();
    emitter.on("dashboard", startedSpy);
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, emitter, spoolDir);

    writeFileSync(join(spoolDir, "alive.log"), "previously logged output");
    writeFileSync(
      join(spoolDir, "alive.json"),
      JSON.stringify({
        id: "alive",
        pid: process.pid,
        command: "sleep",
        args: ["100"],
        runId: "run-alive",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "alive.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "alive", pid: process.pid }),
      "Rehydrating orphaned agent process",
    );
    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: "alive", pid: process.pid, runId: "run-alive" });
    expect(runner.getProcessOutput("alive")).toBe("previously logged output");
    expect(startedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:started", runId: "run-alive", processId: "alive" }),
    );
    expect(vi.mocked(watch)).toHaveBeenCalledWith(
      join(spoolDir, "alive.log"),
      expect.any(Function),
    );
  });

  it("marks a dead orphan as crashed and persists that back to its manifest file", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    // PID 0 is never a valid real process id for process.kill(pid, 0) to
    // succeed against from a non-root test process, so this reliably reads
    // as "dead" without needing to mock process.kill.
    const manifestPath = join(spoolDir, "dead.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "dead",
        pid: 999_999,
        command: "x",
        args: [],
        runId: "r",
        stage: "s",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead", pid: 999_999 }),
      "Orphaned agent process is dead, marking crashed",
    );
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(-1);
    expect(manifest.crashed).toBe(true);
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });
});

describe("ProcessRunner orphan log tailing and finalization", () => {
  it("appends newly-written log content to the buffer when the watcher fires, and tears down cleanly once the process is confirmed dead", () => {
    vi.useFakeTimers();
    const watchCallbacks: Array<() => void> = [];
    const closeSpy = vi.fn();
    vi.mocked(watch).mockImplementation((_path, cb) => {
      watchCallbacks.push(cb as () => void);
      return { close: closeSpy } as never;
    });

    const emitter = new RunEventEmitter();
    const completedSpy = vi.fn();
    emitter.on("dashboard", completedSpy);
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, emitter, spoolDir);

    const logPath = join(spoolDir, "tail.log");
    writeFileSync(logPath, "initial");
    writeFileSync(
      join(spoolDir, "tail.json"),
      JSON.stringify({
        id: "tail",
        pid: process.pid,
        command: "sleep",
        args: [],
        runId: "run-tail",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(watchCallbacks).toHaveLength(1);

    appendFileSync(logPath, " + more output");
    watchCallbacks[0]!();
    expect(runner.getProcessOutput("tail")).toBe("initial + more output");

    // Poll interval fires every 5s; simulate the process finally exiting by
    // making process.kill(pid, 0) throw on the next poll tick.
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });

    vi.advanceTimersByTime(5000);

    expect(closeSpy).toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(completedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:completed", runId: "run-tail", exitCode: -1 }),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "tail" }),
      "Orphaned process has exited",
    );

    // A subsequent watcher callback firing after teardown is a no-op that
    // just closes the (already-closed) watcher again rather than throwing.
    watchCallbacks[0]!();
    expect(closeSpy).toHaveBeenCalledTimes(2);

    killSpy.mockRestore();
  });

  it("finalizes an orphan without throwing even if its manifest file is gone by the time it exits", () => {
    vi.useFakeTimers();
    const watchCallbacks: Array<() => void> = [];
    vi.mocked(watch).mockImplementation((_path, cb) => {
      watchCallbacks.push(cb as () => void);
      return { close: vi.fn() } as never;
    });
    void watchCallbacks;

    const emitter = new RunEventEmitter();
    const completedSpy = vi.fn();
    emitter.on("dashboard", completedSpy);
    const runner = new ProcessRunner("real", makeLogger() as never, emitter, spoolDir);

    const logPath = join(spoolDir, "tail2.log");
    const manifestPath = join(spoolDir, "tail2.json");
    writeFileSync(logPath, "initial");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "tail2",
        pid: process.pid,
        command: "sleep",
        args: [],
        runId: "run-tail2",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    rmSync(manifestPath);

    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });

    expect(() => vi.advanceTimersByTime(5000)).not.toThrow();
    expect(completedSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: "process:completed", runId: "run-tail2" }),
    );

    killSpy.mockRestore();
  });

  it("swallows a read error from the watcher callback without throwing", () => {
    const watchCallbacks: Array<() => void> = [];
    vi.mocked(watch).mockImplementation((_path, cb) => {
      watchCallbacks.push(cb as () => void);
      return { close: vi.fn() } as never;
    });

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const logPath = join(spoolDir, "flaky.log");
    writeFileSync(logPath, "start");
    writeFileSync(
      join(spoolDir, "flaky.json"),
      JSON.stringify({
        id: "flaky",
        pid: process.pid,
        command: "sleep",
        args: [],
        runId: "run-flaky",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    rmSync(logPath);

    expect(() => watchCallbacks[0]!()).not.toThrow();
  });

  it("polls with pid 0 once the tracked entry has already been finalized, instead of throwing on a missing pid", () => {
    vi.useFakeTimers();
    vi.mocked(watch).mockImplementation(() => ({ close: vi.fn() }) as never);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const logPath = join(spoolDir, "gone.log");
    writeFileSync(logPath, "start");
    writeFileSync(
      join(spoolDir, "gone.json"),
      JSON.stringify({
        id: "gone",
        pid: process.pid,
        command: "sleep",
        args: [],
        runId: "run-gone",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    // Finalize the entry out-of-band (as a real exit-detection poll would),
    // leaving the orphan-watch interval still scheduled and about to fire.
    (runner as never as { finalizeOrphan: (id: string) => void }).finalizeOrphan("gone");
    expect(runner.getActiveProcesses()).toHaveLength(0);

    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    vi.advanceTimersByTime(5000);

    expect(killSpy).toHaveBeenCalledWith(0, 0);

    killSpy.mockRestore();
  });
});
