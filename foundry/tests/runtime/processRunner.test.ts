import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeSpoolDir() {
  return mkdtempSync(join(tmpdir(), "process-runner-test-"));
}

function makeOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: process.execPath,
    args: ["-e", "process.exit(0)"],
    cwd: process.cwd(),
    timeoutMs: 5000,
    ...overrides,
  };
}

describe("ProcessRunner — mock mode", () => {
  it("throws when execute() is called without a mock handler configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, makeSpoolDir());
    await expect(runner.execute(makeOptions())).rejects.toThrow(
      "Mock mode enabled but no mock handler configured",
    );
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, makeSpoolDir());
    const handler = vi.fn().mockResolvedValue({
      stdout: "mocked",
      stderr: "",
      exitCode: 0,
      durationMs: 1,
      timedOut: false,
    });
    runner.setMockHandler(handler);

    const result = await runner.execute(makeOptions());

    expect(result.stdout).toBe("mocked");
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe("ProcessRunner — real mode: execute()", () => {
  it("resolves with stdout/stderr/exitCode for a successful process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const result = await runner.execute(
      makeOptions({
        args: ["-e", "process.stdout.write('hello'); process.stderr.write('warn'); process.exit(0)"],
      }),
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("hello");
    expect(result.stderr).toBe("warn");
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  it("resolves with the real non-zero exit code on failure", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const result = await runner.execute(makeOptions({ args: ["-e", "process.exit(3)"] }));

    expect(result.exitCode).toBe(3);
  });

  it("writes provided stdin data to the child process", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const result = await runner.execute(
      makeOptions({
        args: ["-e", "process.stdin.pipe(process.stdout)"],
        stdinData: "echo this back",
      }),
    );

    expect(result.stdout).toBe("echo this back");
    expect(result.exitCode).toBe(0);
  });

  it("rejects with the spawn error when the command does not exist", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    await expect(
      runner.execute(makeOptions({ command: "/no/such/binary-xyz-does-not-exist" })),
    ).rejects.toThrow();
  });

  it("rejects with AgentTimeoutError and kills the process when it exceeds timeoutMs", async () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    await expect(
      runner.execute(
        makeOptions({
          args: ["-e", "setTimeout(() => {}, 30000)"],
          timeoutMs: 100,
        }),
      ),
    ).rejects.toThrow(AgentTimeoutError);
  }, 10000);
});

describe("ProcessRunner — active process tracking", () => {
  it("getActiveProcesses() returns null output for an unknown process and null for missing log", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());
    expect(runner.getActiveProcesses()).toEqual([]);
    expect(runner.getProcessOutput("unknown-id")).toBeNull();
  });

  it("tracks an active process while it runs and emits start/output/completed events", async () => {
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, makeSpoolDir());

    const resultPromise = runner.execute(
      makeOptions({
        args: ["-e", "process.stdout.write('chunk-data'); process.exit(0)"],
        context: { runId: "run-1", stage: "implementing", runtime: "claude-code" },
      }),
    );

    // Immediately after calling execute() (before awaiting), the spawn + entry
    // setup have already run synchronously inside the Promise executor.
    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ runId: "run-1", stage: "implementing", runtime: "claude-code" });
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      active[0].id,
      "implementing",
      "claude-code",
      process.execPath,
    );

    await resultPromise;

    expect(runner.getActiveProcesses()).toEqual([]);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      active[0].id,
      "implementing",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("returns the persisted log output for a completed process by its process id", async () => {
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, makeSpoolDir());

    const resultPromise = runner.execute(
      makeOptions({
        args: ["-e", "process.stdout.write('persisted output'); process.exit(0)"],
        context: { runId: "run-1", stage: "implementing", runtime: "claude-code" },
      }),
    );
    const [active] = runner.getActiveProcesses();
    const processId = active.id;

    await resultPromise;
    // Give the write stream's queued fs writes a tick to flush to disk.
    await new Promise((r) => setTimeout(r, 100));

    const output = runner.getProcessOutput(processId);
    expect(output).toContain("persisted output");
  });
});

describe("ProcessRunner — rehydrateOrphans()", () => {
  it("does nothing (no throw) when the spool directory cannot be read", () => {
    const spoolDir = makeSpoolDir();
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, join(spoolDir, "nested"));
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("marks a manifest for a dead pid as crashed and skips manifests that already completed", () => {
    const spoolDir = makeSpoolDir();
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const deadPid = 2_147_480_000; // astronomically unlikely to be a live pid
    const deadManifest = {
      id: "dead-proc",
      pid: deadPid,
      command: "echo",
      args: [],
      runId: "run-1",
      stage: "implementing",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: join(spoolDir, "dead-proc.log"),
    };
    writeFileSync(join(spoolDir, "dead-proc.json"), JSON.stringify(deadManifest));

    const completedManifest = { ...deadManifest, id: "done-proc", completedAt: new Date().toISOString() };
    writeFileSync(join(spoolDir, "done-proc.json"), JSON.stringify(completedManifest));

    runner.rehydrateOrphans();

    const updated = JSON.parse(readFileSync(join(spoolDir, "dead-proc.json"), "utf-8"));
    expect(updated.crashed).toBe(true);
    expect(updated.exitCode).toBe(-1);
    expect(updated.completedAt).toBeTruthy();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-proc", pid: deadPid }),
      "Orphaned agent process is dead, marking crashed",
    );

    // The already-completed manifest must be left untouched.
    const untouched = JSON.parse(readFileSync(join(spoolDir, "done-proc.json"), "utf-8"));
    expect(untouched.completedAt).toBe(completedManifest.completedAt);
  });

  it("logs a warning and continues when a manifest file contains invalid JSON", () => {
    const spoolDir = makeSpoolDir();
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    writeFileSync(join(spoolDir, "broken.json"), "{ not valid json");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });

  it("rehydrates an orphan whose pid is still alive and emits process:started", () => {
    const spoolDir = makeSpoolDir();
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const manifest = {
      id: "alive-proc",
      pid: process.pid, // the test runner's own pid, guaranteed alive
      command: "echo",
      args: [],
      runId: "run-1",
      stage: "implementing",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: join(spoolDir, "alive-proc.log"),
    };
    writeFileSync(join(spoolDir, "alive-proc.json"), JSON.stringify(manifest));
    writeFileSync(join(spoolDir, "alive-proc.log"), "previously logged output");

    runner.rehydrateOrphans();

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      "alive-proc",
      "implementing",
      "claude-code",
      "echo",
    );
    const active = runner.getActiveProcesses();
    expect(active.find((p) => p.id === "alive-proc")).toBeDefined();
    expect(runner.getProcessOutput("alive-proc")).toContain("previously logged output");
  });
});

describe("ProcessRunner — spool directory creation", () => {
  it("creates the spool directory (including nested paths) if it doesn't exist", () => {
    const base = makeSpoolDir();
    const nested = join(base, "a", "b", "c");
    expect(existsSync(nested)).toBe(false);

    // Constructing the runner must mkdirSync the nested spool path.
    new ProcessRunner("real", makeLogger() as never, undefined, nested);

    expect(existsSync(nested)).toBe(true);
  });
});
