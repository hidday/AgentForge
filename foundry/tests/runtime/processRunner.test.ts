import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeEmitter() {
  return {
    emitProcessStarted: vi.fn(),
    emitProcessCompleted: vi.fn(),
    emitProcessOutput: vi.fn(),
  };
}

function makeFakeChild(pid = 4242) {
  const child: EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
    pid: number;
    killed: boolean;
    kill: ReturnType<typeof vi.fn>;
  } = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    stdin: { write: vi.fn(), end: vi.fn() },
    pid,
    killed: false,
    kill: vi.fn(),
  });
  return child;
}

let spoolDir: string;

beforeEach(() => {
  spoolDir = mkdtempSync(join(tmpdir(), "process-runner-test-"));
  vi.mocked(spawn).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  // Not removing spoolDir here: ProcessRunner opens write streams for its log
  // files asynchronously, and racing that against directory removal produces
  // spurious ENOENT errors unrelated to the behavior under test. tmpdir() is
  // cleaned up by the OS regardless.
});

describe("ProcessRunner.execute (mock mode)", () => {
  it("throws when mock mode is enabled but no handler was configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    await expect(
      runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result verbatim", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    const handlerResult = {
      stdout: "mocked",
      stderr: "",
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
    };
    const handler = vi.fn().mockResolvedValue(handlerResult);
    runner.setMockHandler(handler);

    const options: ProcessSpawnOptions = { command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 };
    const result = await runner.execute(options);

    expect(result).toBe(handlerResult);
    expect(handler).toHaveBeenCalledWith(options);
  });
});

describe("ProcessRunner.execute (real mode)", () => {
  it("resolves with collected stdout/stderr and exit code 0 on a clean exit, tracking the process while active", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const context = { runId: "run-1", stage: "executor", runtime: "claude-code" };
    const promise = runner.execute({
      command: "echo",
      args: ["hi"],
      cwd: "/tmp",
      timeoutMs: 10_000,
      context,
    });

    // allow the synchronous setup (manifest write, emitProcessStarted) to run
    await Promise.resolve();

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ pid: 4242, command: "echo", runId: "run-1", stage: "executor", runtime: "claude-code" });
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith("run-1", active[0].id, "executor", "claude-code", "echo");

    child.stdout.emit("data", Buffer.from("hello "));
    child.stderr.emit("data", Buffer.from("warn: x"));
    child.emit("close", 0);

    const result = await promise;
    expect(result).toEqual({ stdout: "hello ", stderr: "warn: x", exitCode: 0, durationMs: expect.any(Number), timedOut: false });
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith("run-1", active[0].id, "executor", "claude-code", 0, expect.any(Number));

    const manifest = JSON.parse(readFileSync(join(spoolDir, `${active[0].id}.json`), "utf-8"));
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(0);
  });

  it("resolves (does not reject) with the non-zero exit code when the process fails normally", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({ command: "false", args: [], cwd: "/tmp", timeoutMs: 10_000 });
    child.stderr.emit("data", Buffer.from("boom"));
    child.emit("close", 1);

    const result = await promise;
    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("boom");
  });

  it("defaults exit code to 1 when the child reports a null code (e.g. killed by signal)", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 10_000 });
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("rejects with the underlying error when spawn emits an error event, and cleans up tracking", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "nope",
      args: [],
      cwd: "/tmp",
      timeoutMs: 10_000,
      context: { runId: "run-2", stage: "executor", runtime: "claude-code" },
    });
    await Promise.resolve();
    const [active] = runner.getActiveProcesses();

    const err = new Error("ENOENT: spawn nope");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("ENOENT: spawn nope");
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith("run-2", active.id, "executor", "claude-code", -1, expect.any(Number));
  });

  it("writes stdin data and ends the stream when stdinData is provided", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({ command: "cat", args: [], cwd: "/tmp", timeoutMs: 10_000, stdinData: "hello" });
    expect(child.stdin.write).toHaveBeenCalledWith("hello");
    expect(child.stdin.end).toHaveBeenCalled();

    child.emit("close", 0);
    await promise;
  });

  it("ends stdin without writing when no stdinData is provided", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({ command: "cat", args: [], cwd: "/tmp", timeoutMs: 10_000 });
    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(child.stdin.end).toHaveBeenCalled();

    child.emit("close", 0);
    await promise;
  });

  it("rejects with AgentTimeoutError and kills the process when it exceeds timeoutMs", async () => {
    vi.useFakeTimers();
    const child = makeFakeChild();
    child.kill.mockImplementation(() => {
      child.killed = true;
      child.emit("close", null);
    });
    vi.mocked(spawn).mockReturnValue(child as never);
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const promise = runner.execute({
      command: "sleep",
      args: ["100"],
      cwd: "/tmp",
      timeoutMs: 50,
      context: { runId: "run-3", stage: "executor", runtime: "codex" },
    });
    const assertion = expect(promise).rejects.toThrow(AgentTimeoutError);

    await vi.advanceTimersByTimeAsync(50);

    await assertion;
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ command: "sleep", timeoutMs: 50 }),
      "Process timed out",
    );
  });

  it("escalates to SIGKILL if the process has not exited 5s after SIGTERM", async () => {
    vi.useFakeTimers();
    const child = makeFakeChild();
    // SIGTERM handler intentionally does NOT kill the process, to exercise the SIGKILL escalation.
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({ command: "sleep", args: ["100"], cwd: "/tmp", timeoutMs: 50 });
    const assertion = expect(promise).rejects.toThrow(AgentTimeoutError);

    await vi.advanceTimersByTimeAsync(50);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await assertion;
  });

  it("buffers stdout into a rolling window capped at 8KB, keeping only the tail", async () => {
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "yes",
      args: [],
      cwd: "/tmp",
      timeoutMs: 10_000,
      context: { runId: "run-4", stage: "executor", runtime: "claude-code" },
    });
    await Promise.resolve();
    const [active] = runner.getActiveProcesses();

    const big = "a".repeat(9000);
    child.stdout.emit("data", Buffer.from(big));

    const buffered = runner.getProcessOutput(active.id);
    expect(buffered).toHaveLength(8 * 1024);
    expect(buffered).toBe(big.slice(-8 * 1024));

    child.emit("close", 0);
    await promise;
  });

  it("throttles emitProcessOutput to once per 250ms, still emitting once the window has elapsed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const child = makeFakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    void runner.execute({
      command: "yes",
      args: [],
      cwd: "/tmp",
      timeoutMs: 10_000,
      context: { runId: "run-5", stage: "executor", runtime: "claude-code" },
    });
    await Promise.resolve();

    child.stdout.emit("data", Buffer.from("first"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    child.stdout.emit("data", Buffer.from("second-too-soon"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    vi.setSystemTime(10_300);
    child.stdout.emit("data", Buffer.from("third-after-window"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);

    child.emit("close", 0);
  });
});

describe("ProcessRunner.getProcessOutput", () => {
  it("returns null when there is no active entry and no log file on disk", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("unknown-id")).toBeNull();
  });

  it("falls back to reading the spooled log file (tail) when the process is no longer active", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "finished-id.log"), "line one\nline two\n");
    expect(runner.getProcessOutput("finished-id")).toBe("line one\nline two\n");
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("returns without throwing when the spool directory cannot be read", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    rmSync(spoolDir, { recursive: true, force: true });
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that are already marked completed", () => {
    writeFileSync(
      join(spoolDir, "done.json"),
      JSON.stringify({ id: "done", pid: 1, command: "x", args: [], runId: "r", stage: "s", runtime: "codex", startedAt: new Date().toISOString(), logFile: "done.log", completedAt: new Date().toISOString() }),
    );
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);

    runner.rehydrateOrphans();

    expect(killSpy).not.toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(0);
    killSpy.mockRestore();
  });

  it("logs a warning and continues when a manifest file contains invalid JSON", () => {
    writeFileSync(join(spoolDir, "broken.json"), "{ not valid json");
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });

  it("marks a dead orphan as crashed in its manifest instead of re-attaching it", () => {
    const manifestPath = join(spoolDir, "dead-proc.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({ id: "dead-proc", pid: 99999, command: "x", args: [], runId: "r", stage: "s", runtime: "codex", startedAt: new Date().toISOString(), logFile: "dead-proc.log" }),
    );
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.crashed).toBe(true);
    expect(manifest.exitCode).toBe(-1);
    expect(manifest.completedAt).toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-proc", pid: 99999 }),
      "Orphaned agent process is dead, marking crashed",
    );
    killSpy.mockRestore();
  });

  it("re-attaches to a still-alive orphan, then finalizes it once the pid disappears", async () => {
    vi.useFakeTimers();
    const id = "alive-proc";
    const logPath = join(spoolDir, `${id}.log`);
    writeFileSync(logPath, "existing output\n");
    const manifestPath = join(spoolDir, `${id}.json`);
    writeFileSync(
      manifestPath,
      JSON.stringify({ id, pid: 12345, command: "agent", args: [], runId: "run-9", stage: "executor", runtime: "claude-code", startedAt: new Date().toISOString(), logFile: logPath }),
    );

    let liveCalls = 0;
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      liveCalls += 1;
      // First call: rehydrateOrphans' own liveness probe (alive). Subsequent calls:
      // the 5s poll inside tailLogForOrphan -- throw on the second one to simulate exit.
      if (liveCalls >= 2) throw new Error("ESRCH");
      return true;
    });
    const emitter = makeEmitter();
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(1);
    expect(runner.getProcessOutput(id)).toBe("existing output\n");
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith("run-9", id, "executor", "claude-code", "agent");

    await vi.advanceTimersByTimeAsync(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith("run-9", id, "executor", "claude-code", -1, expect.any(Number));
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(-1);

    killSpy.mockRestore();
  });
});
