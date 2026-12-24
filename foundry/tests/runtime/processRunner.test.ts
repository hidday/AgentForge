import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeEmitter() {
  return {
    emitProcessStarted: vi.fn(),
    emitProcessOutput: vi.fn(),
    emitProcessCompleted: vi.fn(),
  };
}

let spoolDir: string;

beforeEach(() => {
  spoolDir = mkdtempSync(join(tmpdir(), "processrunner-test-"));
});

afterEach(() => {
  rmSync(spoolDir, { recursive: true, force: true });
});

describe("ProcessRunner mock mode", () => {
  it("throws when execute() is called without a mock handler configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    await expect(
      runner.execute({ command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    const result = {
      stdout: "mocked",
      stderr: "",
      exitCode: 0,
      durationMs: 1,
      timedOut: false,
    };
    const handler = vi.fn().mockResolvedValue(result);
    runner.setMockHandler(handler);

    const options: ProcessSpawnOptions = { command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 };
    const actual = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(actual).toBe(result);
  });
});

describe("ProcessRunner real mode", () => {
  it("captures stdout and exit code from a real subprocess", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: process.execPath,
      args: ["-e", "console.log('hello-from-child')"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
    });

    expect(result.stdout).toContain("hello-from-child");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it("captures a non-zero exit code and stderr from a failing subprocess", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: process.execPath,
      args: ["-e", "console.error('bad-thing'); process.exit(3)"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
    });

    expect(result.stderr).toContain("bad-thing");
    expect(result.exitCode).toBe(3);
  });

  it("forwards stdinData to the child process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: process.execPath,
      args: ["-e", "process.stdin.on('data', (d) => process.stdout.write('got:' + d))"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
      stdinData: "ping",
    });

    expect(result.stdout).toContain("got:ping");
  });

  it("rejects with AgentTimeoutError when the process exceeds timeoutMs", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({
        command: process.execPath,
        args: ["-e", "setTimeout(() => {}, 5000)"],
        cwd: process.cwd(),
        timeoutMs: 200,
      }),
    ).rejects.toThrow(AgentTimeoutError);
  });

  it("rejects when the command cannot be spawned at all", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({
        command: "/definitely/not/a/real/binary-xyz",
        args: [],
        cwd: process.cwd(),
        timeoutMs: 5000,
      }),
    ).rejects.toThrow();
  });

  it("tracks a process in getActiveProcesses() while running and emits start/output/completion with context", async () => {
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const execPromise = runner.execute({
      command: process.execPath,
      args: ["-e", "process.stdout.write('chunk'); setTimeout(() => {}, 150)"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    await vi.waitFor(() => {
      expect(runner.getActiveProcesses()).toHaveLength(1);
    });
    const active = runner.getActiveProcesses()[0];
    expect(active.runId).toBe("run-1");
    expect(active.stage).toBe("executor");
    expect(active.elapsedMs).toBeGreaterThanOrEqual(0);

    await execPromise;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      expect.any(String),
      "executor",
      "claude-code",
      process.execPath,
    );
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      expect.any(String),
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("writes a completed manifest file with exitCode and durationMs for a tracked process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    await runner.execute({
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
      context: { runId: "run-2", stage: "executor", runtime: "codex" },
    });

    const manifestFile = readdirSync(spoolDir).find((f) => f.endsWith(".json"))!;
    const manifest = JSON.parse(readFileSync(join(spoolDir, manifestFile), "utf-8"));
    expect(manifest.runId).toBe("run-2");
    expect(manifest.exitCode).toBe(0);
    expect(manifest.completedAt).toBeDefined();
    expect(typeof manifest.durationMs).toBe("number");
  });

  it("getProcessOutput() returns the rolling buffer for a currently-active process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const execPromise = runner.execute({
      command: process.execPath,
      args: ["-e", "process.stdout.write('live-output'); setTimeout(() => {}, 150)"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
      context: { runId: "run-3", stage: "executor", runtime: "claude-code" },
    });

    await vi.waitFor(() => {
      const active = runner.getActiveProcesses();
      expect(active).toHaveLength(1);
      expect(runner.getProcessOutput(active[0].id)).toContain("live-output");
    });

    await execPromise;
  });

  it("getProcessOutput() falls back to reading the log file for a completed process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    await runner.execute({
      command: process.execPath,
      args: ["-e", "process.stdout.write('from-log-file')"],
      cwd: process.cwd(),
      timeoutMs: 10_000,
      context: { runId: "run-4", stage: "executor", runtime: "claude-code" },
    });

    const id = readdirSync(spoolDir)
      .find((f) => f.endsWith(".log"))!
      .replace(".log", "");

    expect(runner.getProcessOutput(id)).toContain("from-log-file");
  });

  it("getProcessOutput() returns null for an unknown process id with no log file", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("does-not-exist")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("does nothing when the spool directory has no manifest files", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("does nothing when the spool directory does not exist yet", () => {
    rmSync(spoolDir, { recursive: true, force: true });
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, join(spoolDir, "nested"));
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that are already marked completed", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    writeFileSync(
      join(spoolDir, "done.json"),
      JSON.stringify({
        id: "done",
        pid: 999999,
        command: "echo",
        args: [],
        runId: "run-5",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done.log"),
        completedAt: new Date().toISOString(),
        exitCode: 0,
      }),
    );

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("marks a manifest crashed when its pid is no longer alive", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    // PID 2^31-2 is outside any real process table and will fail process.kill(pid, 0) with ESRCH.
    const deadPid = 2147483646;
    const manifestPath = join(spoolDir, "orphan.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "orphan",
        pid: deadPid,
        command: "echo",
        args: [],
        runId: "run-6",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "orphan.log"),
      }),
    );

    runner.rehydrateOrphans();

    const updated = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(updated.crashed).toBe(true);
    expect(updated.exitCode).toBe(-1);
    expect(updated.completedAt).toBeDefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "orphan", pid: deadPid }),
      "Orphaned agent process is dead, marking crashed",
    );
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("logs a warning and continues when a manifest file contains invalid JSON", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "broken.json"), "{not valid json");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });
});
