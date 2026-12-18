import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function makeMockEmitter() {
  return {
    emitProcessStarted: vi.fn(),
    emitProcessOutput: vi.fn(),
    emitProcessCompleted: vi.fn(),
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeTmpSpoolDir(): string {
  return mkdtempSync(join(tmpdir(), "processrunner-test-"));
}

const tmpDirs: string[] = [];
afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("ProcessRunner mock mode", () => {
  it("throws if execute() is called without a mock handler configured", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, spoolDir);
    await expect(runner.execute({ command: "x", args: [], cwd: ".", timeoutMs: 1000 })).rejects.toThrow(
      "Mock mode enabled but no mock handler configured",
    );
  });

  it("delegates to the configured mock handler with the original options", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const fakeResult = { stdout: "hi", stderr: "", exitCode: 0, durationMs: 1, timedOut: false };
    const handler = vi.fn().mockResolvedValue(fakeResult);
    runner.setMockHandler(handler);

    const options: ProcessSpawnOptions = { command: "x", args: ["a"], cwd: ".", timeoutMs: 1000 };
    const result = await runner.execute(options);

    expect(result).toBe(fakeResult);
    expect(handler).toHaveBeenCalledWith(options);
    expect(logger.debug).toHaveBeenCalled();
  });
});

describe("ProcessRunner real mode", () => {
  it("runs a real subprocess to completion, tracks it while active, and persists a manifest + log", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const options: ProcessSpawnOptions = {
      command: process.execPath,
      args: ["-e", "setTimeout(() => { process.stdout.write('hello-out'); process.exit(0); }, 250)"],
      cwd: process.cwd(),
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    };

    const promise = runner.execute(options);
    await sleep(80);

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0].runId).toBe("run-1");
    expect(active[0].stage).toBe("executor");
    expect(active[0].runtime).toBe("claude-code");
    expect(typeof active[0].pid).toBe("number");
    const processId = active[0].id;

    const result = await promise;

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stdout).toContain("hello-out");

    expect(runner.getActiveProcesses()).toHaveLength(0);

    const persistedOutput = runner.getProcessOutput(processId);
    expect(persistedOutput).toContain("hello-out");

    const manifest = JSON.parse(readFileSync(join(spoolDir, `${processId}.json`), "utf-8"));
    expect(manifest.exitCode).toBe(0);
    expect(manifest.completedAt).toBeTruthy();
    expect(manifest.runId).toBe("run-1");

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "executor",
      "claude-code",
      process.execPath,
    );
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
    expect(emitter.emitProcessOutput).toHaveBeenCalled();
  });

  it("returns the non-zero exit code of a failing subprocess", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: process.execPath,
      args: ["-e", "process.exit(7)"],
      cwd: process.cwd(),
      timeoutMs: 5000,
    });

    expect(result.exitCode).toBe(7);
    expect(result.timedOut).toBe(false);
  });

  it("writes stdinData to the child process's stdin", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const result = await runner.execute({
      command: process.execPath,
      args: ["-e", "process.stdin.on('data', (d) => process.stdout.write('echo:' + d))"],
      cwd: process.cwd(),
      timeoutMs: 5000,
      stdinData: "ping",
    });

    expect(result.stdout).toContain("echo:ping");
  });

  it("rejects with AgentTimeoutError and kills the child when the timeout elapses", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    await expect(
      runner.execute({
        command: process.execPath,
        args: ["-e", "setTimeout(() => {}, 10000)"],
        cwd: process.cwd(),
        timeoutMs: 150,
        context: { runId: "run-2", stage: "executor", runtime: "codex" },
      }),
    ).rejects.toMatchObject({
      name: "AgentTimeoutError",
      agent: "codex/executor",
      timeoutMs: 150,
    });

    expect(runner.getActiveProcesses()).toHaveLength(0);
  }, 10000);

  it("rejects when the command cannot be spawned (ENOENT)", async () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({
        command: "/definitely/not/a/real/binary-xyz",
        args: [],
        cwd: process.cwd(),
        timeoutMs: 5000,
      }),
    ).rejects.toThrow();
  });
});

describe("ProcessRunner.getProcessOutput", () => {
  it("returns null when there is no active process and no log file for the id", () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("no-such-process")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("does nothing when the spool directory has no manifests", () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("skips manifests that are already marked completed", () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    writeFileSync(
      join(spoolDir, "done.json"),
      JSON.stringify({
        id: "done",
        pid: 1,
        command: "x",
        args: [],
        runId: "run-done",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done.log"),
        completedAt: new Date().toISOString(),
      }),
    );

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalledWith(
      expect.anything(),
      "Rehydrating orphaned agent process",
    );
  });

  it("marks an orphaned manifest crashed when its pid is no longer running", () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const manifestPath = join(spoolDir, "dead.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "dead",
        // A pid astronomically unlikely to correspond to a live process.
        pid: 2_147_483_000,
        command: "x",
        args: [],
        runId: "run-dead",
        stage: "executor",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead", pid: 2_147_483_000 }),
      "Orphaned agent process is dead, marking crashed",
    );
    const updated = JSON.parse(readFileSync(manifestPath, "utf-8"));
    expect(updated.crashed).toBe(true);
    expect(updated.exitCode).toBe(-1);
    expect(updated.completedAt).toBeTruthy();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });

  it("logs a warning and continues when a manifest file is corrupt JSON", () => {
    const spoolDir = makeTmpSpoolDir();
    tmpDirs.push(spoolDir);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    writeFileSync(join(spoolDir, "corrupt.json"), "{ not valid json");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "corrupt.json" }),
      "Failed to process manifest",
    );
  });
});
