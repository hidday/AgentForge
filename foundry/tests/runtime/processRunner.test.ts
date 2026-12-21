import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AgentTimeoutError } from "../../src/utils/errors.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

import { spawn } from "node:child_process";
import { ProcessRunner } from "../../src/runtime/processRunner.js";

class FakeChildProcess extends EventEmitter {
  pid: number | undefined = 4242;
  stdin = { write: vi.fn(), end: vi.fn() };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  killed = false;
  kill = vi.fn((_signal?: string) => {
    // left to tests to flip `killed` if they want to simulate a successful kill
  });
}

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

describe("ProcessRunner", () => {
  let spoolDir: string;
  let logger: ReturnType<typeof makeMockLogger>;
  const spawnMock = spawn as unknown as ReturnType<typeof vi.fn>;

  beforeEach(() => {
    spoolDir = mkdtempSync(join(tmpdir(), "process-runner-test-"));
    logger = makeMockLogger();
    spawnMock.mockReset();
  });

  afterEach(async () => {
    // Give any WriteStream opened during the test a tick to finish opening/flushing
    // before we remove its directory, so a late async fs error doesn't leak as an
    // unhandled rejection into a later test.
    await new Promise((resolve) => setTimeout(resolve, 10));
    rmSync(spoolDir, { recursive: true, force: true });
  });

  describe("mock mode", () => {
    it("throws when no mock handler has been configured", async () => {
      const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
      await expect(
        runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 }),
      ).rejects.toThrow("Mock mode enabled but no mock handler configured");
    });

    it("delegates to the configured mock handler and returns its result", async () => {
      const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
      const result = {
        stdout: "mock stdout",
        stderr: "",
        exitCode: 0,
        durationMs: 5,
        timedOut: false,
      };
      const handler = vi.fn().mockResolvedValue(result);
      runner.setMockHandler(handler);

      const out = await runner.execute({
        command: "echo",
        args: ["hi"],
        cwd: "/tmp",
        timeoutMs: 1000,
      });

      expect(out).toBe(result);
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ command: "echo", args: ["hi"] }),
      );
      expect(logger.debug).toHaveBeenCalledWith(
        expect.objectContaining({ command: "echo", args: ["hi"], cwd: "/tmp" }),
        "Executing mock process",
      );
    });
  });

  describe("real mode: success and failure exit codes", () => {
    it("resolves with stdout/stderr/exitCode 0 on a clean exit, with no context tracking", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "echo",
        args: ["hello"],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      fakeChild.stdout.emit("data", Buffer.from("hello\n"));
      fakeChild.emit("close", 0);

      const result = await promise;
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("hello\n");
      expect(result.stderr).toBe("");
      expect(result.timedOut).toBe(false);
      expect(typeof result.durationMs).toBe("number");
      expect(logger.info).toHaveBeenCalledWith(
        expect.objectContaining({ command: "echo", exitCode: 0 }),
        "Process completed",
      );
    });

    it("resolves (does not reject) with a non-zero exit code", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "false",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      fakeChild.stderr.emit("data", Buffer.from("boom"));
      fakeChild.emit("close", 1);

      const result = await promise;
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toBe("boom");
    });

    it("defaults exitCode to 1 when close emits a null code", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "killed-by-signal",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      fakeChild.emit("close", null);

      const result = await promise;
      expect(result.exitCode).toBe(1);
    });

    it("writes stdinData and ends stdin when provided", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "cat",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        stdinData: "ping",
      });

      expect(fakeChild.stdin.write).toHaveBeenCalledWith("ping");
      expect(fakeChild.stdin.end).toHaveBeenCalled();

      fakeChild.emit("close", 0);
      await promise;
    });

    it("ends stdin without writing when no stdinData is given", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "cat",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      expect(fakeChild.stdin.write).not.toHaveBeenCalled();
      expect(fakeChild.stdin.end).toHaveBeenCalled();

      fakeChild.emit("close", 0);
      await promise;
    });

    it("rejects with the spawn error on a process error event", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "does-not-exist",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      const spawnError = new Error("ENOENT: command not found");
      fakeChild.emit("error", spawnError);

      await expect(promise).rejects.toThrow("ENOENT: command not found");
    });
  });

  describe("real mode: timeout handling", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("sends SIGTERM on timeout, then SIGKILL if the process has not died, and rejects with AgentTimeoutError", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "slow",
        args: [],
        cwd: "/tmp",
        timeoutMs: 1000,
      });

      await vi.advanceTimersByTimeAsync(1000);
      expect(fakeChild.kill).toHaveBeenCalledWith("SIGTERM");

      await vi.advanceTimersByTimeAsync(5000);
      expect(fakeChild.kill).toHaveBeenCalledWith("SIGKILL");

      fakeChild.emit("close", null);
      await expect(promise).rejects.toThrow(AgentTimeoutError);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ command: "slow", timeoutMs: 1000 }),
        "Process timed out",
      );
    });

    it("does not send SIGKILL if the process was already killed after SIGTERM", async () => {
      const fakeChild = new FakeChildProcess();
      fakeChild.kill.mockImplementation(() => {
        fakeChild.killed = true;
      });
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "slow",
        args: [],
        cwd: "/tmp",
        timeoutMs: 1000,
      });

      await vi.advanceTimersByTimeAsync(1000);
      expect(fakeChild.kill).toHaveBeenCalledWith("SIGTERM");
      expect(fakeChild.kill).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(5000);
      expect(fakeChild.kill).toHaveBeenCalledTimes(1);

      fakeChild.emit("close", 0);
      await expect(promise).rejects.toThrow(AgentTimeoutError);
    });

    it("does not reject with AgentTimeoutError when the process closes before the timeout fires", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      const promise = runner.execute({
        command: "fast",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      });

      fakeChild.emit("close", 0);
      const result = await promise;
      expect(result.timedOut).toBe(false);
      expect(fakeChild.kill).not.toHaveBeenCalled();
    });
  });

  describe("real mode: process context tracking (active processes, manifest, emitter)", () => {
    it("tracks an active process, writes a manifest, and emits started/output/completed events", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);

      const emitter = {
        emitProcessStarted: vi.fn(),
        emitProcessOutput: vi.fn(),
        emitProcessCompleted: vi.fn(),
      };

      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const promise = runner.execute({
        command: "claude",
        args: ["--print"],
        cwd: "/tmp",
        timeoutMs: 5000,
        context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
      });

      expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
        "run-1",
        expect.any(String),
        "executor",
        "claude-code",
        "claude",
      );

      const active = runner.getActiveProcesses();
      expect(active).toHaveLength(1);
      expect(active[0]).toMatchObject({
        pid: fakeChild.pid,
        command: "claude",
        runId: "run-1",
        stage: "executor",
        runtime: "claude-code",
      });
      expect(active[0]!.elapsedMs).toBeGreaterThanOrEqual(0);

      const processId = active[0]!.id;
      const manifestPath = join(spoolDir, `${processId}.json`);
      expect(existsSync(manifestPath)).toBe(true);
      const manifestBefore = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifestBefore.completedAt).toBeUndefined();

      fakeChild.stdout.emit("data", Buffer.from("partial output"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledWith(
        "run-1",
        processId,
        "partial output",
      );

      // Output while the process is still active comes from the in-memory buffer.
      expect(runner.getProcessOutput(processId)).toBe("partial output");

      fakeChild.emit("close", 0);
      const result = await promise;
      expect(result.exitCode).toBe(0);

      expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
        "run-1",
        processId,
        "executor",
        "claude-code",
        0,
        expect.any(Number),
      );
      expect(runner.getActiveProcesses()).toHaveLength(0);

      const manifestAfter = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(manifestAfter.exitCode).toBe(0);
      expect(typeof manifestAfter.completedAt).toBe("string");
    });

    it("does not track an active process when context is provided but the child has no pid", async () => {
      const fakeChild = new FakeChildProcess();
      fakeChild.pid = undefined;
      spawnMock.mockReturnValue(fakeChild);

      const emitter = {
        emitProcessStarted: vi.fn(),
        emitProcessOutput: vi.fn(),
        emitProcessCompleted: vi.fn(),
      };

      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        context: { runId: "run-2", stage: "executor", runtime: "claude-code" },
      });

      expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
      expect(runner.getActiveProcesses()).toHaveLength(0);

      fakeChild.emit("close", 0);
      await promise;

      expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
    });

    it("truncates the emitted output chunk to the last 500 characters", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);
      const emitter = {
        emitProcessStarted: vi.fn(),
        emitProcessOutput: vi.fn(),
        emitProcessCompleted: vi.fn(),
      };

      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        context: { runId: "run-3", stage: "executor", runtime: "claude-code" },
      });

      const longChunk = "x".repeat(600);
      fakeChild.stdout.emit("data", Buffer.from(longChunk));

      const [, , emittedChunk] = emitter.emitProcessOutput.mock.calls[0] as [
        string,
        string,
        string,
      ];
      expect(emittedChunk).toHaveLength(500);
      expect(emittedChunk).toBe("x".repeat(500));

      fakeChild.emit("close", 0);
      await promise;
    });

    it("does not emit a second output event within the throttle window", async () => {
      vi.useFakeTimers();
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);
      const emitter = {
        emitProcessStarted: vi.fn(),
        emitProcessOutput: vi.fn(),
        emitProcessCompleted: vi.fn(),
      };

      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        context: { runId: "run-4", stage: "executor", runtime: "claude-code" },
      });

      fakeChild.stdout.emit("data", Buffer.from("chunk one"));
      fakeChild.stdout.emit("data", Buffer.from("chunk two"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(300);
      fakeChild.stdout.emit("data", Buffer.from("chunk three"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);

      fakeChild.emit("close", 0);
      await promise;
      vi.useRealTimers();
    });

    it("caps the rolling buffer at 8KB, keeping only the tail", async () => {
      const fakeChild = new FakeChildProcess();
      spawnMock.mockReturnValue(fakeChild);
      const emitter = {
        emitProcessStarted: vi.fn(),
        emitProcessOutput: vi.fn(),
        emitProcessCompleted: vi.fn(),
      };

      const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
        context: { runId: "run-5", stage: "executor", runtime: "claude-code" },
      });

      const active = runner.getActiveProcesses();
      const processId = active[0]!.id;

      fakeChild.stdout.emit("data", Buffer.from("a".repeat(5000)));
      fakeChild.stdout.emit("data", Buffer.from("b".repeat(5000)));

      const buffered = runner.getProcessOutput(processId);
      expect(buffered).not.toBeNull();
      expect(buffered!.length).toBeLessThanOrEqual(8 * 1024);
      expect(buffered!.endsWith("b".repeat(100))).toBe(true);

      fakeChild.emit("close", 0);
      await promise;
    });
  });

  describe("getProcessOutput", () => {
    it("returns null when the process is neither active nor has a log file", () => {
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      expect(runner.getProcessOutput("unknown-id")).toBeNull();
    });

    it("reads from the on-disk log file for a completed process not in memory", () => {
      const processId = "completed-proc-1";
      writeFileSync(join(spoolDir, `${processId}.log`), "logged output from disk");

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      expect(runner.getProcessOutput(processId)).toBe("logged output from disk");
    });

    it("returns null when the log file exists but cannot be read as a file", () => {
      const processId = "bad-log-proc";
      // Create a directory at the expected log path so readFileSync fails (EISDIR).
      mkdirSync(join(spoolDir, `${processId}.log`));

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      expect(runner.getProcessOutput(processId)).toBeNull();
    });
  });

  describe("rehydrateOrphans", () => {
    it("does nothing when the spool directory cannot be read", () => {
      rmSync(spoolDir, { recursive: true, force: true });
      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      // Constructor recreates the directory; remove it again to force readdirSync to fail.
      rmSync(spoolDir, { recursive: true, force: true });

      expect(() => runner.rehydrateOrphans()).not.toThrow();
      expect(runner.getActiveProcesses()).toHaveLength(0);
    });

    it("skips manifests that are already marked completed", () => {
      const manifest = {
        id: "done-proc",
        pid: 1,
        command: "echo",
        args: [],
        runId: "run-1",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done-proc.log"),
        completedAt: new Date().toISOString(),
        exitCode: 0,
      };
      writeFileSync(join(spoolDir, "done-proc.json"), JSON.stringify(manifest));

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      runner.rehydrateOrphans();

      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("marks a manifest as crashed when its pid is no longer alive", () => {
      const manifest = {
        id: "dead-proc",
        pid: 999_999,
        command: "echo",
        args: [],
        runId: "run-1",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead-proc.log"),
      };
      const manifestPath = join(spoolDir, "dead-proc.json");
      writeFileSync(manifestPath, JSON.stringify(manifest));

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      runner.rehydrateOrphans();

      expect(runner.getActiveProcesses()).toHaveLength(0);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ processId: "dead-proc", pid: 999_999 }),
        "Orphaned agent process is dead, marking crashed",
      );

      const updated = JSON.parse(readFileSync(manifestPath, "utf-8"));
      expect(updated.crashed).toBe(true);
      expect(updated.exitCode).toBe(-1);
      expect(typeof updated.completedAt).toBe("string");
    });

    it("logs a warning and continues when a manifest file contains malformed JSON", () => {
      writeFileSync(join(spoolDir, "bad.json"), "{ not valid json");

      const manifest = {
        id: "dead-proc-2",
        pid: 999_998,
        command: "echo",
        args: [],
        runId: "run-1",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead-proc-2.log"),
      };
      writeFileSync(join(spoolDir, "dead-proc-2.json"), JSON.stringify(manifest));

      const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
      expect(() => runner.rehydrateOrphans()).not.toThrow();

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ file: "bad.json" }),
        "Failed to process manifest",
      );
      // The well-formed sibling manifest should still be processed (marked crashed).
      const updated = JSON.parse(readFileSync(join(spoolDir, "dead-proc-2.json"), "utf-8"));
      expect(updated.crashed).toBe(true);
    });

    it("rehydrates a manifest whose pid is still alive into the active process map", () => {
      vi.useFakeTimers();
      try {
        const manifest = {
          id: "alive-proc",
          pid: process.pid,
          command: "claude",
          args: [],
          runId: "run-9",
          stage: "executor",
          runtime: "claude-code",
          startedAt: new Date().toISOString(),
          logFile: join(spoolDir, "alive-proc.log"),
        };
        writeFileSync(join(spoolDir, "alive-proc.json"), JSON.stringify(manifest));
        writeFileSync(join(spoolDir, "alive-proc.log"), "existing log content");

        const emitter = { emitProcessStarted: vi.fn() };
        const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);
        runner.rehydrateOrphans();

        expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
          "run-9",
          "alive-proc",
          "executor",
          "claude-code",
          "claude",
        );
        const active = runner.getActiveProcesses();
        expect(active).toHaveLength(1);
        expect(active[0]).toMatchObject({ id: "alive-proc", pid: process.pid, runId: "run-9" });
        expect(runner.getProcessOutput("alive-proc")).toBe("existing log content");
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    });
  });
});
