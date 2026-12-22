import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return { ...actual, writeFileSync: vi.fn(actual.writeFileSync) };
});

import { spawn } from "node:child_process";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

const mockedSpawn = vi.mocked(spawn);
const mockedWriteFileSync = vi.mocked(writeFileSync);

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

interface FakeChild extends EventEmitter {
  pid: number;
  killed: boolean;
  kill: ReturnType<typeof vi.fn>;
  stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
  stdout: EventEmitter;
  stderr: EventEmitter;
}

function createFakeChild(pid = 4242): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.pid = pid;
  child.killed = false;
  child.kill = vi.fn(() => {
    child.killed = true;
    return true;
  });
  child.stdin = { write: vi.fn(), end: vi.fn() };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  return child;
}

// Real fs.WriteStream opens happen on the libuv threadpool and can still be
// in flight when a test's own cleanup runs. Rather than race per-test
// deletes against those async opens, every test gets its own fresh
// subdirectory, and the whole parent is removed once after the file's
// tests have all settled.
let baseDir: string;
let spoolDir: string;

beforeAll(() => {
  baseDir = mkdtempSync(join(tmpdir(), "processRunner-test-"));
});

afterAll(async () => {
  // Real fs.WriteStream opens (queued on the libuv threadpool by production
  // code under test) can still be in flight at this point; give them a brief
  // real-clock window to settle before the backing directory disappears,
  // so a late "open" callback doesn't fire against a deleted path.
  await new Promise((r) => setTimeout(r, 100));
  rmSync(baseDir, { recursive: true, force: true });
});

beforeEach(() => {
  spoolDir = mkdtempSync(join(baseDir, "run-"));
  mockedSpawn.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: "claude",
    args: ["--print"],
    cwd: "/tmp",
    timeoutMs: 60_000,
    ...overrides,
  };
}

describe("ProcessRunner construction", () => {
  it("creates the spool directory if it does not exist", () => {
    const nested = join(spoolDir, "nested", "deeper");
    expect(existsSync(nested)).toBe(false);
    new ProcessRunner("mock", makeLogger() as never, undefined, nested);
    expect(existsSync(nested)).toBe(true);
  });
});

describe("ProcessRunner.execute in mock mode", () => {
  it("rejects when no mock handler has been configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    await expect(runner.execute(baseOptions())).rejects.toThrow(
      "Mock mode enabled but no mock handler configured",
    );
  });

  it("delegates to the configured mock handler and returns its result verbatim", async () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const result = {
      stdout: "ok",
      stderr: "",
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
    };
    const handler = vi.fn().mockResolvedValue(result);
    runner.setMockHandler(handler);

    const options = baseOptions();
    const out = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(out).toBe(result);
    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({ command: "claude", args: ["--print"] }),
      "Executing mock process",
    );
  });
});

describe("ProcessRunner.execute in real mode (no context)", () => {
  it("resolves with concatenated stdout/stderr and exit code on a clean exit", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("warn"));
    child.emit("close", 0);

    const result = await promise;
    expect(result.stdout).toBe("hello world");
    expect(result.stderr).toBe("warn");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(typeof result.durationMs).toBe("number");
  });

  it("propagates a non-zero exit code without treating it as a failure by itself", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    child.emit("close", 2);

    const result = await promise;
    expect(result.exitCode).toBe(2);
  });

  it("defaults exit code to 1 when the child closes with a null code (e.g. killed by signal)", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("rejects when the child process emits an 'error' event (e.g. ENOENT)", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    const err = new Error("spawn claude ENOENT");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("spawn claude ENOENT");
  });

  it("writes stdinData to the child and ends stdin when provided", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions({ stdinData: "input payload" }));
    expect(child.stdin.write).toHaveBeenCalledWith("input payload");
    expect(child.stdin.end).toHaveBeenCalledTimes(1);
    child.emit("close", 0);
    await promise;
  });

  it("ends stdin without writing when no stdinData is provided", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions());
    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(child.stdin.end).toHaveBeenCalledTimes(1);
    child.emit("close", 0);
    await promise;
  });

  it("rejects with AgentTimeoutError and SIGTERMs the child once the timeout elapses", async () => {
    vi.useFakeTimers();
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(baseOptions({ timeoutMs: 1000 }));
    await vi.advanceTimersByTimeAsync(1000);

    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    child.emit("close", null);

    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("escalates to SIGKILL if the child has not exited 5s after SIGTERM", async () => {
    vi.useFakeTimers();
    const child = createFakeChild();
    // Simulate a process unresponsive to SIGTERM: kill() is called but `killed`
    // never flips to true, so the runner's follow-up check must escalate.
    child.kill = vi.fn(() => true);
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    void runner.execute(baseOptions({ timeoutMs: 1000 })).catch(() => {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    expect(child.killed).toBe(false);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(child.kill).toHaveBeenCalledTimes(2);
  });

  it("does not escalate to SIGKILL if the child reports killed=true after SIGTERM", async () => {
    vi.useFakeTimers();
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    void runner.execute(baseOptions({ timeoutMs: 1000 })).catch(() => {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(child.killed).toBe(true); // our fake kill() sets this synchronously

    await vi.advanceTimersByTimeAsync(5_000);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });
});

describe("ProcessRunner.execute in real mode (with context) — active process tracking", () => {
  it("tracks the process while running, writes a manifest, and emits process:started", async () => {
    const child = createFakeChild(5150);
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-1", stage: "executor", runtime: "claude-code" } }),
    );

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      pid: 5150,
      command: "claude",
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
    });
    expect(active[0]!.elapsedMs).toBeGreaterThanOrEqual(0);

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      active[0]!.id,
      "executor",
      "claude-code",
      "claude",
    );

    const manifestFiles = readFileSync(join(spoolDir, `${active[0]!.id}.json`), "utf-8");
    const manifest = JSON.parse(manifestFiles) as { runId: string; pid: number };
    expect(manifest.runId).toBe("run-1");
    expect(manifest.pid).toBe(5150);

    child.emit("close", 0);
    await promise;
  });

  it("removes the process from the active list and finalizes the manifest on completion", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-1", stage: "executor", runtime: "claude-code" } }),
    );
    const [{ id: processId }] = runner.getActiveProcesses();
    child.emit("close", 0);
    await promise;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );

    const manifest = JSON.parse(readFileSync(join(spoolDir, `${processId}.json`), "utf-8")) as {
      completedAt?: string;
      exitCode?: number;
    };
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(0);
  });

  it("caps the in-memory rolling buffer at 8KB and keeps only the tail", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-1", stage: "executor", runtime: "claude-code" } }),
    );
    const [{ id: processId }] = runner.getActiveProcesses();

    const bigChunk = "a".repeat(100) + "B".repeat(9000);
    child.stdout.emit("data", Buffer.from(bigChunk));

    const output = runner.getProcessOutput(processId);
    expect(output).not.toBeNull();
    expect(output!.length).toBe(8 * 1024);
    expect(output!.endsWith("B")).toBe(true);
    expect(output!.includes("a")).toBe(false);

    child.emit("close", 0);
    await promise;
  });

  it("throttles process:output emissions to at most once per 250ms", async () => {
    vi.useFakeTimers();
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-1", stage: "executor", runtime: "claude-code" } }),
    );

    child.stdout.emit("data", Buffer.from("first"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    child.stdout.emit("data", Buffer.from("second-immediately"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(300);
    child.stdout.emit("data", Buffer.from("third-after-wait"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);

    child.emit("close", 0);
    await promise;
  });

  it("sets exitCode -1 and still cleans up tracking when the child errors after context was created", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-1", stage: "executor", runtime: "claude-code" } }),
    );
    const [{ id: processId }] = runner.getActiveProcesses();

    child.emit("error", new Error("boom"));
    await expect(promise).rejects.toThrow("boom");

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
  });
});

describe("ProcessRunner.getProcessOutput for inactive processes", () => {
  it("returns null when there is no active entry and no log file on disk", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("nonexistent-id")).toBeNull();
  });

  it("reads and tail-truncates the log file from disk when the process is no longer active", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    const content = "x".repeat(100) + "Y".repeat(9000);
    writeFileSync(join(spoolDir, "old-proc.log"), content);

    const output = runner.getProcessOutput("old-proc");
    expect(output).not.toBeNull();
    expect(output!.length).toBe(8 * 1024);
    expect(output!.startsWith("Y")).toBe(true);
  });

  it("returns null (not throw) when the log path exists but cannot be read as a file", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    // A directory at the expected log path makes readFileSync throw EISDIR.
    mkdirSync(join(spoolDir, "dir-proc.log"));
    expect(runner.getProcessOutput("dir-proc")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  it("does nothing when the spool directory cannot be read", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    rmSync(spoolDir, { recursive: true, force: true });
    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that are already marked completed", () => {
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", makeLogger() as never, emitter as never, spoolDir);
    writeFileSync(
      join(spoolDir, "done-proc.json"),
      JSON.stringify({
        id: "done-proc",
        pid: 1,
        command: "claude",
        args: [],
        runId: "run-1",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "done-proc.log"),
        completedAt: new Date().toISOString(),
      }),
    );

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
  });

  it("rehydrates a still-alive orphan: tracks it, restores buffered output, and emits process:started", () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH: no such process");
    });

    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    writeFileSync(join(spoolDir, "alive-proc.log"), "previous output");
    writeFileSync(
      join(spoolDir, "alive-proc.json"),
      JSON.stringify({
        id: "alive-proc",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-7",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "alive-proc.log"),
      }),
    );

    runner.rehydrateOrphans();

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: "alive-proc", runId: "run-7", pid: process.pid });
    expect(runner.getProcessOutput("alive-proc")).toBe("previous output");
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-7",
      "alive-proc",
      "executor",
      "claude-code",
      "claude",
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "alive-proc", pid: process.pid }),
      "Rehydrating orphaned agent process",
    );

    killSpy.mockRestore();
  });

  it("marks a dead orphan's manifest as crashed and logs a warning, without tracking it as active", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH: no such process");
    });

    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    writeFileSync(
      join(spoolDir, "dead-proc.json"),
      JSON.stringify({
        id: "dead-proc",
        pid: 999_999,
        command: "claude",
        args: [],
        runId: "run-8",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "dead-proc.log"),
      }),
    );

    runner.rehydrateOrphans();

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-proc", pid: 999_999 }),
      "Orphaned agent process is dead, marking crashed",
    );

    const manifest = JSON.parse(readFileSync(join(spoolDir, "dead-proc.json"), "utf-8")) as {
      crashed?: boolean;
      exitCode?: number;
      completedAt?: string;
    };
    expect(manifest.crashed).toBe(true);
    expect(manifest.exitCode).toBe(-1);
    expect(manifest.completedAt).toBeDefined();

    killSpy.mockRestore();
  });

  it("logs a warning and continues when a manifest file contains malformed JSON", () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "broken.json"), "{ not valid json");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });

  it("ignores non-.json files in the spool directory", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    writeFileSync(join(spoolDir, "some-proc.log"), "leftover log, no manifest");
    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
  });
});

describe("ProcessRunner private finalizeOrphan (invoked once an orphan's watcher detects exit)", () => {
  it("removes the orphan from tracking, finalizes its manifest, and emits process:completed", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH");
    });
    vi.useFakeTimers();

    const emitter = makeEmitter();
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    writeFileSync(join(spoolDir, "orphan-2.log"), "orphan output");
    writeFileSync(
      join(spoolDir, "orphan-2.json"),
      JSON.stringify({
        id: "orphan-2",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-9",
        stage: "reviewer",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "orphan-2.log"),
      }),
    );
    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    (
      runner as unknown as { finalizeOrphan: (id: string) => void }
    ).finalizeOrphan("orphan-2");

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-9",
      "orphan-2",
      "reviewer",
      "codex",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "orphan-2" }),
      "Orphaned process has exited",
    );

    const manifest = JSON.parse(readFileSync(join(spoolDir, "orphan-2.json"), "utf-8")) as {
      completedAt?: string;
      exitCode?: number;
    };
    expect(manifest.completedAt).toBeDefined();
    expect(manifest.exitCode).toBe(-1);

    killSpy.mockRestore();
  });

  it("is a no-op when called for a process id that is not tracked", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, spoolDir);
    expect(() =>
      (runner as unknown as { finalizeOrphan: (id: string) => void }).finalizeOrphan("missing"),
    ).not.toThrow();
  });
});

describe("ProcessRunner orphan liveness polling (tailLogForOrphan's 5s interval)", () => {
  function rehydrateAliveOrphan(
    runner: ProcessRunner,
    id: string,
    runId: string,
  ): void {
    writeFileSync(join(spoolDir, `${id}.log`), "orphan output");
    writeFileSync(
      join(spoolDir, `${id}.json`),
      JSON.stringify({
        id,
        pid: process.pid,
        command: "claude",
        args: [],
        runId,
        stage: "reviewer",
        runtime: "codex",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, `${id}.log`),
      }),
    );
    runner.rehydrateOrphans();
  }

  it("keeps polling (no finalize) while the orphaned process stays alive across a 5s tick", () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH");
    });

    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", makeLogger() as never, emitter as never, spoolDir);
    rehydrateAliveOrphan(runner, "poll-alive", "run-10");
    expect(runner.getActiveProcesses()).toHaveLength(1);

    vi.advanceTimersByTime(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(1);
    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();

    killSpy.mockRestore();
  });

  it("finalizes the orphan automatically once a 5s poll tick finds the pid gone", () => {
    vi.useFakeTimers();
    const killSpy = vi
      .spyOn(process, "kill")
      .mockImplementationOnce(() => true) // initial alive check inside rehydrateOrphans
      .mockImplementation(() => {
        throw new Error("ESRCH"); // dies before the first poll tick
      });

    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);
    rehydrateAliveOrphan(runner, "poll-dead", "run-11");
    expect(runner.getActiveProcesses()).toHaveLength(1);

    vi.advanceTimersByTime(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-11",
      "poll-dead",
      "reviewer",
      "codex",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "poll-dead" }),
      "Orphaned process has exited",
    );

    killSpy.mockRestore();
  });
});

describe("ProcessRunner manifest write failures are tolerated (best-effort persistence)", () => {
  it("cleanupProcess swallows a writeFileSync failure instead of rejecting the in-flight execute() call", async () => {
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute(
      baseOptions({ context: { runId: "run-12", stage: "executor", runtime: "claude-code" } }),
    );
    // Let the initial (start) manifest write through, then fail only the
    // completion-time rewrite inside cleanupProcess.
    mockedWriteFileSync.mockImplementationOnce(() => {
      throw new Error("ENOSPC: no space left on device");
    });

    child.emit("close", 0);
    const result = await promise;

    expect(result.exitCode).toBe(0);
    // cleanupProcess still removes tracking and emits completion even though
    // the manifest rewrite itself failed.
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-12",
      expect.any(String),
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("finalizeOrphan swallows a writeFileSync failure instead of throwing", () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH");
    });

    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", makeLogger() as never, emitter as never, spoolDir);
    writeFileSync(join(spoolDir, "finalize-fail.log"), "output");
    writeFileSync(
      join(spoolDir, "finalize-fail.json"),
      JSON.stringify({
        id: "finalize-fail",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-13",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "finalize-fail.log"),
      }),
    );
    runner.rehydrateOrphans();

    mockedWriteFileSync.mockImplementationOnce(() => {
      throw new Error("ENOSPC: no space left on device");
    });

    expect(() =>
      (runner as unknown as { finalizeOrphan: (id: string) => void }).finalizeOrphan(
        "finalize-fail",
      ),
    ).not.toThrow();

    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-13",
      "finalize-fail",
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );

    killSpy.mockRestore();
  });
});
