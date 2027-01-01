import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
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
  spoolDir = mkdtempSync(join(tmpdir(), "process-runner-test-"));
});

afterEach(() => {
  rmSync(spoolDir, { recursive: true, force: true });
});

describe("ProcessRunner mock mode", () => {
  it("throws when executing in mock mode with no handler configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    const handler = vi.fn().mockResolvedValue({
      stdout: "mocked out",
      stderr: "",
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
    });
    runner.setMockHandler(handler);

    const options: ProcessSpawnOptions = { command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 };
    const result = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(result.stdout).toBe("mocked out");
  });
});

describe("ProcessRunner.getActiveProcesses / getProcessOutput (idle state)", () => {
  it("returns an empty list when nothing is running", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(runner.getActiveProcesses()).toEqual([]);
  });

  it("returns null for an unknown process id with no log file", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("does-not-exist")).toBeNull();
  });

  it("reads the tail of a log file on disk for a completed process id", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "proc-123.log"), "hello from the log\n");

    expect(runner.getProcessOutput("proc-123")).toBe("hello from the log\n");
  });
});

describe("ProcessRunner.execute (real mode, real subprocesses)", () => {
  it("resolves with captured stdout/stderr and exit code 0 on success", async () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const result = await runner.execute({
      command: "/bin/sh",
      args: ["-c", "printf out; printf err 1>&2"],
      cwd: "/tmp",
      timeoutMs: 5000,
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("out");
    expect(result.stderr).toBe("err");
    expect(result.timedOut).toBe(false);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ exitCode: 0 }),
      "Process completed",
    );
  });

  it("resolves with a non-zero exit code rather than throwing", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: "/bin/sh",
      args: ["-c", "exit 7"],
      cwd: "/tmp",
      timeoutMs: 5000,
    });

    expect(result.exitCode).toBe(7);
  });

  it("writes stdin to the child process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: "/bin/sh",
      args: ["-c", "cat"],
      cwd: "/tmp",
      timeoutMs: 5000,
      stdinData: "piped input",
    });

    expect(result.stdout).toBe("piped input");
  });

  it("rejects when the command cannot be spawned", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({
        command: "/this/binary/does/not/exist",
        args: [],
        cwd: "/tmp",
        timeoutMs: 5000,
      }),
    ).rejects.toThrow();
  });

  it("rejects with AgentTimeoutError and kills the process when it exceeds timeoutMs", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({
        command: "sleep",
        args: ["30"],
        cwd: "/tmp",
        timeoutMs: 100,
        context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
      }),
    ).rejects.toThrow(AgentTimeoutError);
  }, 10_000);

  it("tracks a process as active, writes a manifest, and emits started/completed events when context is provided", async () => {
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const resultPromise = runner.execute({
      command: "/bin/sh",
      args: ["-c", "sleep 0.1; printf done"],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    // Give the child a brief moment to spawn and register before inspecting.
    await new Promise((r) => setTimeout(r, 20));

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ runId: "run-1", stage: "executor", runtime: "claude-code" });
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      active[0]!.id,
      "executor",
      "claude-code",
      "/bin/sh",
    );

    const manifestPath = join(spoolDir, `${active[0]!.id}.json`);
    expect(existsSync(manifestPath)).toBe(true);

    const result = await resultPromise;
    expect(result.stdout).toBe("done");
    expect(runner.getActiveProcesses()).toEqual([]);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      active[0]!.id,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );

    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as { completedAt?: string; exitCode?: number };
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(0);
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("does nothing when the spool directory has no manifest files", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that are already marked completed", () => {
    const logger = makeLogger();
    const emitter = makeEmitter();
    writeFileSync(
      join(spoolDir, "done-proc.json"),
      JSON.stringify({
        id: "done-proc",
        pid: 99999999,
        command: "echo",
        args: [],
        runId: "run-1",
        stage: "planner",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done-proc.log"),
        completedAt: new Date().toISOString(),
        exitCode: 0,
      }),
    );
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    runner.rehydrateOrphans();

    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
  });

  it("marks a manifest as crashed when its pid is no longer alive", () => {
    const logger = makeLogger();
    const emitter = makeEmitter();
    // PID astronomically unlikely to be in use.
    const deadPid = 2_000_000_000;
    const manifestPath = join(spoolDir, "dead-proc.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "dead-proc",
        pid: deadPid,
        command: "echo",
        args: [],
        runId: "run-1",
        stage: "planner",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead-proc.log"),
      }),
    );
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-proc", pid: deadPid }),
      "Orphaned agent process is dead, marking crashed",
    );
    const manifest = JSON.parse(readFileSync(manifestPath, "utf-8")) as {
      completedAt?: string;
      exitCode?: number;
      crashed?: boolean;
    };
    expect(manifest.crashed).toBe(true);
    expect(manifest.exitCode).toBe(-1);
    expect(manifest.completedAt).toBeDefined();
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
  });

  it("logs a warning and continues when a manifest file contains invalid JSON", () => {
    const logger = makeLogger();
    writeFileSync(join(spoolDir, "broken.json"), "{ not valid json");
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });
});
