import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessContext, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, watch: vi.fn(() => ({ close: vi.fn() })) };
});

const spawnMock = spawn as unknown as Mock;
const watchMock = watch as unknown as Mock;

class FakeChildProcess extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = { write: vi.fn(), end: vi.fn() };
  pid: number;
  killed = false;
  kill: Mock;

  constructor(pid = 4242, opts: { killsCleanly?: boolean } = {}) {
    super();
    this.pid = pid;
    const killsCleanly = opts.killsCleanly ?? true;
    this.kill = vi.fn(() => {
      if (killsCleanly) this.killed = true;
      return true;
    });
  }
}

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

describe("ProcessRunner", () => {
  let spoolDir: string;

  beforeEach(() => {
    spoolDir = mkdtempSync(join(tmpdir(), "processrunner-test-"));
    spawnMock.mockReset();
    watchMock.mockClear();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    // ProcessRunner opens its per-process log file asynchronously (via the
    // libuv thread pool). Give any such pending open a moment to settle
    // before removing the spool directory out from under it — otherwise a
    // late ENOENT surfaces as an unhandled error during a later test.
    await new Promise((resolve) => setTimeout(resolve, 20));
    rmSync(spoolDir, { recursive: true, force: true });
  });

  describe("mock mode", () => {
    it("delegates to the configured mock handler and returns its result", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
      const handler = vi.fn().mockResolvedValue({
        stdout: "ok",
        stderr: "",
        exitCode: 0,
        durationMs: 1,
        timedOut: false,
      });
      runner.setMockHandler(handler);

      const options: ProcessSpawnOptions = {
        command: "echo",
        args: ["hi"],
        cwd: "/tmp",
        timeoutMs: 1000,
      };
      const result = await runner.execute(options);

      expect(handler).toHaveBeenCalledWith(options);
      expect(result.stdout).toBe("ok");
      expect(logger.debug).toHaveBeenCalled();
      expect(spawnMock).not.toHaveBeenCalled();
    });

    it("throws when mock mode is enabled but no handler was configured", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);

      await expect(
        runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 }),
      ).rejects.toThrow("Mock mode enabled but no mock handler configured");
    });
  });

  describe("real mode — successful lifecycle", () => {
    it("resolves with concatenated stdout/stderr and exitCode 0 on a clean exit", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({
        command: "claude",
        args: ["--version"],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      child.stdout.emit("data", Buffer.from("hello "));
      child.stdout.emit("data", Buffer.from("world"));
      child.stderr.emit("data", Buffer.from("warn"));
      child.emit("close", 0);

      const result = await promise;
      expect(result.stdout).toBe("hello world");
      expect(result.stderr).toBe("warn");
      expect(result.exitCode).toBe(0);
      expect(result.timedOut).toBe(false);
      expect(result.durationMs).toEqual(expect.any(Number));
      expect(child.stdin.end).toHaveBeenCalled();
      expect(child.stdin.write).not.toHaveBeenCalled();
    });

    it("writes stdinData to the child before ending stdin when provided", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({
        command: "codex",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        stdinData: "prompt text",
      });
      child.emit("close", 0);
      await promise;

      expect(child.stdin.write).toHaveBeenCalledWith("prompt text");
      expect(child.stdin.end).toHaveBeenCalled();
    });

    it("merges extra env vars with process.env when spawning", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        env: { FOO: "bar" },
      });
      child.emit("close", 0);
      await promise;

      expect(spawnMock).toHaveBeenCalledWith(
        "claude",
        [],
        expect.objectContaining({
          cwd: "/tmp",
          env: expect.objectContaining({ FOO: "bar" }),
        }),
      );
    });
  });

  describe("real mode — failure / non-zero exit", () => {
    it("resolves (does not reject) with a non-zero exit code and captured stderr", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({ command: "codex", args: [], cwd: "/tmp", timeoutMs: 5000 });
      child.stderr.emit("data", Buffer.from("boom"));
      child.emit("close", 1);

      const result = await promise;
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toBe("boom");
      expect(result.timedOut).toBe(false);
    });

    it("defaults exitCode to 1 when the close event reports a null code", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({ command: "codex", args: [], cwd: "/tmp", timeoutMs: 5000 });
      child.emit("close", null);

      const result = await promise;
      expect(result.exitCode).toBe(1);
    });

    it("rejects when the subprocess emits an error event (e.g. spawn ENOENT)", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({
        command: "does-not-exist",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      });
      const err = Object.assign(new Error("spawn does-not-exist ENOENT"), { code: "ENOENT" });
      child.emit("error", err);

      await expect(promise).rejects.toBe(err);
    });
  });

  describe("real mode — timeout handling", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    it("rejects with AgentTimeoutError and sends SIGTERM once timeoutMs elapses", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(1111, { killsCleanly: true });
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-1", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 1000,
        context,
      });
      promise.catch(() => {});

      await vi.advanceTimersByTimeAsync(1000);
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");

      child.emit("close", 143);
      await expect(promise).rejects.toThrow(AgentTimeoutError);
      await expect(promise).rejects.toThrow(/executor/);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ command: "claude", timeoutMs: 1000 }),
        "Process timed out",
      );
    });

    it("escalates to SIGKILL if the process has not been killed 5s after SIGTERM", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(2222, { killsCleanly: false });
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 1000 });
      promise.catch(() => {});

      await vi.advanceTimersByTimeAsync(1000);
      expect(child.kill).toHaveBeenNthCalledWith(1, "SIGTERM");

      await vi.advanceTimersByTimeAsync(5000);
      expect(child.kill).toHaveBeenNthCalledWith(2, "SIGKILL");

      child.emit("close", 137);
      await expect(promise).rejects.toThrow(AgentTimeoutError);
    });

    it("does not send SIGKILL when the process already exited cleanly after SIGTERM", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(3333, { killsCleanly: true });
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 1000 });
      promise.catch(() => {});

      await vi.advanceTimersByTimeAsync(1000);
      expect(child.kill).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5000);
      expect(child.kill).toHaveBeenCalledTimes(1);

      child.emit("close", 143);
      await expect(promise).rejects.toThrow(AgentTimeoutError);
    });

    it("clears the timeout and does not reject when the process exits before timeoutMs", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 1000 });
      child.emit("close", 0);
      const result = await promise;
      expect(result.timedOut).toBe(false);

      await vi.advanceTimersByTimeAsync(10_000);
      expect(child.kill).not.toHaveBeenCalled();
    });
  });

  describe("active process tracking + manifest lifecycle", () => {
    it("tracks concurrent processes with correct metadata while active, and clears them on completion", async () => {
      const logger = makeMockLogger();
      const emitter = makeMockEmitter();
      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

      const childA = new FakeChildProcess(111);
      const childB = new FakeChildProcess(222);
      spawnMock.mockReturnValueOnce(childA).mockReturnValueOnce(childB);

      const ctxA: ProcessContext = { runId: "run-a", stage: "planner", runtime: "claude-code" };
      const ctxB: ProcessContext = { runId: "run-b", stage: "reviewer", runtime: "codex" };

      const pA = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context: ctxA });
      const pB = runner.execute({ command: "codex", args: [], cwd: "/tmp", timeoutMs: 5000, context: ctxB });

      const active = runner.getActiveProcesses();
      expect(active).toHaveLength(2);
      const a = active.find((p) => p.pid === 111)!;
      expect(a).toMatchObject({
        runId: "run-a",
        stage: "planner",
        runtime: "claude-code",
        command: "claude",
      });
      expect(a.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(new Date(a.startedAt).toISOString()).toBe(a.startedAt);

      expect(emitter.emitProcessStarted).toHaveBeenCalledTimes(2);
      expect(emitter.emitProcessStarted).toHaveBeenCalledWith("run-a", a.id, "planner", "claude-code", "claude");

      childA.emit("close", 0);
      childB.emit("close", 0);
      await Promise.all([pA, pB]);

      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(emitter.emitProcessCompleted).toHaveBeenCalledTimes(2);
      expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
        "run-a",
        a.id,
        "planner",
        "claude-code",
        0,
        expect.any(Number),
      );
    });

    it("writes a process manifest on spawn and updates it with exit metadata on completion", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(333);
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-x", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({
        command: "claude",
        args: ["--flag"],
        cwd: "/tmp",
        timeoutMs: 5000,
        context,
      });

      const processId = runner.getActiveProcesses()[0]!.id;
      const manifestPath = join(spoolDir, `${processId}.json`);
      const manifestWhileRunning = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifestWhileRunning).toMatchObject({
        pid: 333,
        command: "claude",
        args: ["--flag"],
        runId: "run-x",
        stage: "executor",
        runtime: "claude-code",
      });
      expect(manifestWhileRunning.completedAt).toBeUndefined();

      child.emit("close", 7);
      await promise;

      const manifestAfter = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifestAfter.exitCode).toBe(7);
      expect(typeof manifestAfter.completedAt).toBe("string");
      expect(typeof manifestAfter.durationMs).toBe("number");
    });

    it("updates the manifest with exitCode -1 when the subprocess errors out", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(444);
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-y", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context });
      const processId = runner.getActiveProcesses()[0]!.id;
      child.emit("error", new Error("boom"));

      await expect(promise).rejects.toThrow("boom");
      expect(runner.getActiveProcesses()).toHaveLength(0);

      const manifestPath = join(spoolDir, `${processId}.json`);
      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifest.exitCode).toBe(-1);
    });

    it("does not create a manifest or tracked entry when no context is given", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(555);
      spawnMock.mockReturnValue(child);

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000 });
      expect(runner.getActiveProcesses()).toHaveLength(0);
      child.emit("close", 0);
      await promise;
      expect(runner.getActiveProcesses()).toHaveLength(0);
    });
  });

  describe("getProcessOutput", () => {
    it("returns the in-memory rolling buffer for an active process", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(666);
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-z", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context });
      const processId = runner.getActiveProcesses()[0]!.id;

      child.stdout.emit("data", Buffer.from("partial output"));
      expect(runner.getProcessOutput(processId)).toBe("partial output");

      child.emit("close", 0);
      await promise;
    });

    it("truncates the in-memory rolling buffer once it exceeds the 8KB cap", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess(777);
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-cap", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context });
      const processId = runner.getActiveProcesses()[0]!.id;

      child.stdout.emit("data", Buffer.from("a".repeat(5000)));
      child.stdout.emit("data", Buffer.from("b".repeat(5000) + "[TAIL]"));

      const output = runner.getProcessOutput(processId)!;
      expect(output.length).toBeLessThanOrEqual(8 * 1024);
      expect(output.endsWith("[TAIL]")).toBe(true);

      child.emit("close", 0);
      await promise;
    });

    it("returns null for an unknown process id with no log file on disk", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      expect(runner.getProcessOutput("nonexistent-id")).toBeNull();
    });

    it("reads and tail-truncates the log file from disk once the process is no longer active", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const big = "y".repeat(9000);
      writeFileSync(join(spoolDir, "disk-proc.log"), big);

      const output = runner.getProcessOutput("disk-proc");
      expect(output).not.toBeNull();
      expect(output!.length).toBe(8 * 1024);
      expect(output).toBe(big.slice(-8 * 1024));
    });

    it("returns null when the log file exists but cannot be read", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      mkdirSync(join(spoolDir, "dir-proc.log"));
      expect(runner.getProcessOutput("dir-proc")).toBeNull();
    });
  });

  describe("appendToBuffer output throttling", () => {
    it("emits the first output chunk immediately but throttles a chunk that follows within 250ms", async () => {
      vi.useFakeTimers();
      const logger = makeMockLogger();
      const emitter = makeMockEmitter();
      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const child = new FakeChildProcess(888);
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-throttle", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context });

      child.stdout.emit("data", Buffer.from("first"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
      expect(emitter.emitProcessOutput).toHaveBeenLastCalledWith(
        "run-throttle",
        expect.any(String),
        "first",
      );

      child.stdout.emit("data", Buffer.from("second-too-soon"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(250);
      child.stdout.emit("data", Buffer.from("third"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);
      expect(emitter.emitProcessOutput).toHaveBeenLastCalledWith(
        "run-throttle",
        expect.any(String),
        "third",
      );

      child.emit("close", 0);
      await promise;
    });

    it("truncates the emitted chunk to its last 500 characters when it is longer than that", async () => {
      const logger = makeMockLogger();
      const emitter = makeMockEmitter();
      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const child = new FakeChildProcess(999);
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-long", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context });

      const longChunk = "z".repeat(600) + "[END]";
      child.stdout.emit("data", Buffer.from(longChunk));

      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
      const [, , emittedChunk] = emitter.emitProcessOutput.mock.calls[0]!;
      expect(emittedChunk).toHaveLength(500);
      expect(emittedChunk.endsWith("[END]")).toBe(true);

      child.emit("close", 0);
      await promise;
    });

    it("does not throw or attempt to emit when no emitter was configured", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const child = new FakeChildProcess();
      spawnMock.mockReturnValue(child);
      const context: ProcessContext = { runId: "run-noemit", stage: "executor", runtime: "claude-code" };

      const promise = runner.execute({ command: "claude", args: [], cwd: "/tmp", timeoutMs: 5000, context });
      expect(() => child.stdout.emit("data", Buffer.from("x"))).not.toThrow();
      child.emit("close", 0);
      await promise;
    });
  });

  describe("rehydrateOrphans", () => {
    it("is a no-op when the spool directory cannot be read", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      rmSync(spoolDir, { recursive: true, force: true });
      expect(() => runner.rehydrateOrphans()).not.toThrow();
      expect(runner.getActiveProcesses()).toHaveLength(0);
    });

    it("ignores non-JSON files and manifests that are already completed", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      writeFileSync(join(spoolDir, "notes.txt"), "irrelevant");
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
          logFile: "x.log",
          completedAt: new Date().toISOString(),
          exitCode: 0,
        }),
      );

      runner.rehydrateOrphans();
      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(watchMock).not.toHaveBeenCalled();
    });

    it("logs a warning and continues when a manifest file is malformed JSON", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      writeFileSync(join(spoolDir, "broken.json"), "{not valid json");

      expect(() => runner.rehydrateOrphans()).not.toThrow();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ file: "broken.json" }),
        "Failed to process manifest",
      );
      expect(runner.getActiveProcesses()).toHaveLength(0);
    });

    it("marks an orphan as crashed when its pid is no longer alive", () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const manifestPath = join(spoolDir, "dead-proc.json");
      writeFileSync(
        manifestPath,
        JSON.stringify({
          id: "dead-proc",
          pid: 999999999,
          command: "claude",
          args: [],
          runId: "run-1",
          stage: "executor",
          runtime: "claude-code",
          startedAt: new Date().toISOString(),
          logFile: "dead-proc.log",
        }),
      );

      runner.rehydrateOrphans();

      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifest.crashed).toBe(true);
      expect(manifest.exitCode).toBe(-1);
      expect(typeof manifest.completedAt).toBe("string");
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ processId: "dead-proc", pid: 999999999 }),
        "Orphaned agent process is dead, marking crashed",
      );
      expect(runner.getActiveProcesses()).toHaveLength(0);
    });

    it("rehydrates a live orphan into active tracking and preloads its existing log content", async () => {
      const logger = makeMockLogger();
      const emitter = makeMockEmitter();
      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

      const logPath = join(spoolDir, "live-proc.log");
      writeFileSync(logPath, "existing output\n");
      const manifestPath = join(spoolDir, "live-proc.json");
      writeFileSync(
        manifestPath,
        JSON.stringify({
          id: "live-proc",
          pid: process.pid,
          command: "claude",
          args: [],
          runId: "run-live",
          stage: "executor",
          runtime: "claude-code",
          startedAt: new Date().toISOString(),
          logFile: logPath,
        }),
      );

      runner.rehydrateOrphans();
      // Let the async WriteStream open for the rehydrated log complete before
      // afterEach removes the spool directory, to avoid a spurious ENOENT.
      await new Promise((resolve) => setImmediate(resolve));

      expect(watchMock).toHaveBeenCalledWith(logPath, expect.any(Function));
      expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
        "run-live",
        "live-proc",
        "executor",
        "claude-code",
        "claude",
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ processId: "live-proc", pid: process.pid }),
        "Rehydrating orphaned agent process",
      );

      const active = runner.getActiveProcesses();
      expect(active).toHaveLength(1);
      expect(active[0]).toMatchObject({ id: "live-proc", pid: process.pid, runId: "run-live" });
      expect(runner.getProcessOutput("live-proc")).toBe("existing output\n");
    });

    it("rehydrates a live orphan even when its log file does not exist yet", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

      const logPath = join(spoolDir, "no-log-yet.log");
      writeFileSync(
        join(spoolDir, "no-log-yet.json"),
        JSON.stringify({
          id: "no-log-yet",
          pid: process.pid,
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
      await new Promise((resolve) => setImmediate(resolve));
      expect(runner.getProcessOutput("no-log-yet")).toBe("");
    });

    it("appends newly written log content to the rolling buffer via the file watch callback", async () => {
      const logger = makeMockLogger();
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

      const logPath = join(spoolDir, "tailed-proc.log");
      writeFileSync(logPath, "initial\n");
      writeFileSync(
        join(spoolDir, "tailed-proc.json"),
        JSON.stringify({
          id: "tailed-proc",
          pid: process.pid,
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
      await new Promise((resolve) => setImmediate(resolve));
      const watchCallback = watchMock.mock.calls[0]![1] as () => void;

      writeFileSync(logPath, "initial\nmore output\n", { flag: "a" });
      watchCallback();

      expect(runner.getProcessOutput("tailed-proc")).toContain("more output");
    });

    it("finalizes an orphan as crashed once polling detects its pid has died", async () => {
      vi.useFakeTimers();
      const logger = makeMockLogger();
      const emitter = makeMockEmitter();
      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

      const logPath = join(spoolDir, "polled-proc.log");
      writeFileSync(logPath, "hi\n");
      const manifestPath = join(spoolDir, "polled-proc.json");
      writeFileSync(
        manifestPath,
        JSON.stringify({
          id: "polled-proc",
          pid: 55555,
          command: "claude",
          args: [],
          runId: "run-poll",
          stage: "executor",
          runtime: "claude-code",
          startedAt: new Date().toISOString(),
          logFile: logPath,
        }),
      );

      let call = 0;
      vi.spyOn(process, "kill").mockImplementation(() => {
        call += 1;
        if (call === 1) return true;
        throw new Error("ESRCH");
      });

      runner.rehydrateOrphans();
      // Fake timers are active in this test, so flush the pending (fake)
      // microtask queue instead of a real setImmediate.
      await vi.advanceTimersByTimeAsync(0);
      expect(runner.getActiveProcesses()).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(5000);

      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
        "run-poll",
        "polled-proc",
        "executor",
        "claude-code",
        -1,
        expect.any(Number),
      );
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ processId: "polled-proc", pid: 55555 }),
        "Orphaned process has exited",
      );

      const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifest.exitCode).toBe(-1);
      expect(typeof manifest.completedAt).toBe("string");
    });
  });
});
