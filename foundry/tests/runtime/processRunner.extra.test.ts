import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, appendFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

import { spawn } from "node:child_process";

const mockedSpawn = vi.mocked(spawn);

interface FakeChild extends EventEmitter {
  pid: number;
  killed: boolean;
  kill: ReturnType<typeof vi.fn>;
  stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
  stdout: EventEmitter;
  stderr: EventEmitter;
}

function createFakeChild(pid = 5151): FakeChild {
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

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: "claude",
    args: ["--print"],
    cwd: "/tmp",
    timeoutMs: 60_000,
    ...overrides,
  };
}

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

// Real fs.WriteStream opens happen on the libuv threadpool and can still be
// in flight when a test's own cleanup runs (see tests/runtime/processRunner.test.ts
// for the same pattern). Every test gets its own fresh subdirectory, and the
// whole parent is removed once, with a settling delay, after all tests here
// have finished — never between individual tests.
let baseDir: string;
let spoolDir: string;

beforeAll(() => {
  baseDir = mkdtempSync(join(tmpdir(), "processRunner-extra-test-"));
});

afterAll(async () => {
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

async function waitFor(check: () => boolean, timeoutMs = 2000, intervalMs = 25): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error("waitFor: condition not met within timeout");
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

describe("ProcessRunner.rehydrateOrphans — alive orphan with no pre-existing log file", () => {
  it("tolerates a missing log file: tracks the process with an empty rolling buffer instead of throwing", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH: no such process");
    });
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    // Intentionally do NOT create "no-log-proc.log" before rehydrating, so
    // both the manifest-rehydration read (processRunner.ts ~161-166) and the
    // tailLogForOrphan() initial size read (~200-204) hit their catch paths.
    writeFileSync(
      join(spoolDir, "no-log-proc.json"),
      JSON.stringify({
        id: "no-log-proc",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-99",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "no-log-proc.log"),
      }),
    );

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: "no-log-proc", runId: "run-99" });
    expect(runner.getProcessOutput("no-log-proc")).toBe("");
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-99",
      "no-log-proc",
      "executor",
      "claude-code",
      "claude",
    );

    killSpy.mockRestore();
  });

  it("tails new content appended to an orphan's log file after rehydration and grows the rolling buffer", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH: no such process");
    });
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    const logPath = join(spoolDir, "tailed-proc.log");
    writeFileSync(logPath, "initial content\n");
    writeFileSync(
      join(spoolDir, "tailed-proc.json"),
      JSON.stringify({
        id: "tailed-proc",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-55",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(runner.getProcessOutput("tailed-proc")).toBe("initial content\n");

    appendFileSync(logPath, "freshly appended tail chunk\n");

    await waitFor(() =>
      (runner.getProcessOutput("tailed-proc") ?? "").includes("freshly appended tail chunk"),
    );

    expect(runner.getProcessOutput("tailed-proc")).toContain("initial content");
    expect(runner.getProcessOutput("tailed-proc")).toContain("freshly appended tail chunk");

    killSpy.mockRestore();
  });

  it("truncates a long appended chunk to its last 500 chars before emitting process:output", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH: no such process");
    });
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    const logPath = join(spoolDir, "long-chunk-proc.log");
    writeFileSync(logPath, "");
    writeFileSync(
      join(spoolDir, "long-chunk-proc.json"),
      JSON.stringify({
        id: "long-chunk-proc",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-66",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();

    const longChunk = "Q".repeat(900) + "[END_MARKER]";
    appendFileSync(logPath, longChunk);

    await waitFor(() => emitter.emitProcessOutput.mock.calls.length > 0);

    const [, , emittedChunk] = emitter.emitProcessOutput.mock.calls[0]!;
    expect(emittedChunk.length).toBeLessThanOrEqual(500);
    expect(emittedChunk).toContain("[END_MARKER]");

    killSpy.mockRestore();
  });
});

describe("ProcessRunner constructor — default spool directory", () => {
  it("resolves and creates '.foundry/processes' relative to cwd when no spoolDir is given", () => {
    const defaultPath = resolve(".foundry/processes");
    const alreadyExisted = existsSync(defaultPath);

    new ProcessRunner("mock", makeLogger() as never);

    expect(existsSync(defaultPath)).toBe(true);

    if (!alreadyExisted) {
      rmSync(resolve(".foundry"), { recursive: true, force: true });
    }
  });
});

describe("ProcessRunner.rehydrateOrphans — malformed manifest file", () => {
  it("logs a warning and skips a manifest file that is not valid JSON, without throwing or tracking it", () => {
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    writeFileSync(join(spoolDir, "corrupt.json"), "{ this is not valid json ::");

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "corrupt.json" }),
      "Failed to process manifest",
    );
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
  });

  it("falls back to String(err) in the warning when the manifest-processing failure is a non-Error throw", () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid) return true;
      throw new Error("ESRCH: no such process");
    });
    const logger = makeLogger();
    // emitProcessStarted is called synchronously inside rehydrateOrphans' per-manifest
    // try block for a still-alive orphan; throwing a non-Error value there exercises
    // the `String(err)` fallback arm of `err instanceof Error ? err.message : String(err)`.
    const emitter = {
      emitProcessStarted: vi.fn(() => {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw "non-error rejection from emitter";
      }),
      emitProcessOutput: vi.fn(),
      emitProcessCompleted: vi.fn(),
    };
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    writeFileSync(
      join(spoolDir, "emitter-throws.json"),
      JSON.stringify({
        id: "emitter-throws",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-1",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: join(spoolDir, "emitter-throws.log"),
      }),
    );

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        file: "emitter-throws.json",
        error: "non-error rejection from emitter",
      }),
      "Failed to process manifest",
    );

    killSpy.mockRestore();
  });
});

describe("ProcessRunner.rehydrateOrphans — liveness poll detects a later process death", () => {
  it("stops polling, closes the watcher, and finalizes the orphan once process.kill starts throwing", async () => {
    vi.useFakeTimers();
    let alive = true;
    const killSpy = vi.spyOn(process, "kill").mockImplementation((pid) => {
      if (pid === process.pid && alive) return true;
      throw new Error("ESRCH: no such process");
    });
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    const logPath = join(spoolDir, "dying-proc.log");
    writeFileSync(logPath, "still running\n");
    const manifestPath = join(spoolDir, "dying-proc.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({
        id: "dying-proc",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-88",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);

    // Simulate the process dying sometime after rehydration, then let the
    // 5s liveness poll interval observe it on its next tick.
    alive = false;
    await vi.advanceTimersByTimeAsync(5_000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-88",
      "dying-proc",
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dying-proc" }),
      "Orphaned process has exited",
    );

    killSpy.mockRestore();
    vi.useRealTimers();
  });

  it("falls back to pid 0 in the liveness probe once the tracked entry has already been removed", async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    const logPath = join(spoolDir, "vanished-proc.log");
    writeFileSync(logPath, "still running\n");
    writeFileSync(
      join(spoolDir, "vanished-proc.json"),
      JSON.stringify({
        id: "vanished-proc",
        pid: process.pid,
        command: "claude",
        args: [],
        runId: "run-89",
        stage: "executor",
        runtime: "claude-code",
        startedAt: new Date().toISOString(),
        logFile: logPath,
      }),
    );

    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses()).toHaveLength(1);
    killSpy.mockClear();

    // Simulate the entry disappearing from internal tracking through some
    // other path (e.g. a concurrent cleanup) before the next poll tick, so
    // `this.activeProcesses.get(processId)?.pid` is undefined and the `?? 0`
    // fallback supplies the probed pid instead.
    (
      runner as unknown as { activeProcesses: Map<string, unknown> }
    ).activeProcesses.delete("vanished-proc");

    await vi.advanceTimersByTimeAsync(5_000);

    expect(killSpy).toHaveBeenCalledWith(0, 0);

    killSpy.mockRestore();
    vi.useRealTimers();
  });
});

describe("ProcessRunner.executeReal — timeout label uses context runtime/stage when present", () => {
  it("includes '<runtime>/<stage>' in the AgentTimeoutError message when context is set", async () => {
    vi.useFakeTimers();
    const child = createFakeChild();
    mockedSpawn.mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute(
      baseOptions({
        timeoutMs: 1000,
        context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
      }),
    );
    await vi.advanceTimersByTimeAsync(1000);
    child.emit("close", null);

    await expect(promise).rejects.toThrow(AgentTimeoutError);
    await expect(promise).rejects.toThrow("claude-code/executor");
  });
});

describe("ProcessRunner.cleanupProcess — unknown processId", () => {
  it("is a no-op (does not throw, does not log) when the process is not tracked", () => {
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("mock", logger as never, emitter as never, spoolDir);

    expect(() =>
      (
        runner as unknown as {
          cleanupProcess: (id: string, exitCode: number, durationMs: number) => void;
        }
      ).cleanupProcess("never-tracked-id", 0, 10),
    ).not.toThrow();

    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
  });
});
