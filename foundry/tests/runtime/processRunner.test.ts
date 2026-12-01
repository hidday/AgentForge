import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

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

interface FakeChild extends EventEmitter {
  pid: number;
  killed: boolean;
  stdout: EventEmitter;
  stderr: EventEmitter;
  stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
  kill: ReturnType<typeof vi.fn>;
}

function makeFakeChild(pid = 1234): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.pid = pid;
  child.killed = false;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { write: vi.fn(), end: vi.fn() };
  child.kill = vi.fn();
  return child;
}

async function flush(): Promise<void> {
  await new Promise((r) => setTimeout(r, 30));
}

let spoolDirs: string[] = [];
function makeSpoolDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "process-runner-test-"));
  spoolDirs.push(dir);
  return dir;
}

describe("ProcessRunner (mock mode)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws when execute() is called without a mock handler configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, makeSpoolDir());
    await expect(
      runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const logger = makeLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, makeSpoolDir());
    const handlerResult = {
      stdout: "mock stdout",
      stderr: "",
      exitCode: 0,
      durationMs: 5,
      timedOut: false,
    };
    const handler = vi.fn().mockResolvedValue(handlerResult);
    runner.setMockHandler(handler);

    const options = { command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 };
    const result = await runner.execute(options);

    expect(handler).toHaveBeenCalledWith(options);
    expect(result).toBe(handlerResult);
    expect(logger.debug).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", args: ["hi"], cwd: "/tmp" }),
      "Executing mock process",
    );
    // spawn should never be touched in mock mode
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
  });

  it("never spawns a real process in mock mode even when the handler rejects", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, makeSpoolDir());
    runner.setMockHandler(vi.fn().mockRejectedValue(new Error("handler blew up")));

    await expect(
      runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("handler blew up");
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
  });
});

describe("ProcessRunner (real mode) — basic lifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("spawns with the given command/args/cwd/env and resolves stdout/stderr/exitCode on close", async () => {
    const child = makeFakeChild(111);
    vi.mocked(spawn).mockReturnValue(child as never);
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, makeSpoolDir());

    const promise = runner.execute({
      command: "echo",
      args: ["hi"],
      cwd: "/tmp/work",
      env: { FOO: "bar" },
      timeoutMs: 5000,
    });

    expect(spawn).toHaveBeenCalledWith(
      "echo",
      ["hi"],
      expect.objectContaining({
        cwd: "/tmp/work",
        env: expect.objectContaining({ FOO: "bar" }),
        stdio: ["pipe", "pipe", "pipe"],
      }),
    );
    // No stdinData provided -> stdin.end() called, but never write()
    expect(child.stdin.end).toHaveBeenCalledTimes(1);
    expect(child.stdin.write).not.toHaveBeenCalled();

    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("a warning"));
    child.emit("close", 0);

    const result = await promise;
    expect(result.stdout).toBe("hello world");
    expect(result.stderr).toBe("a warning");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(typeof result.durationMs).toBe("number");
  });

  it("writes stdinData then ends stdin when stdinData is provided", async () => {
    const child = makeFakeChild(112);
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const promise = runner.execute({
      command: "cat",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      stdinData: "line one\n",
    });

    expect(child.stdin.write).toHaveBeenCalledWith("line one\n");
    expect(child.stdin.end).toHaveBeenCalledTimes(1);

    child.emit("close", 0);
    await promise;
  });

  it("defaults a null close code to exit code 1", async () => {
    const child = makeFakeChild(113);
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const promise = runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 5000 });
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("defaults a null close code to exit code 1 for the tracked-process cleanup path too", async () => {
    const child = makeFakeChild(1130);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, makeSpoolDir());

    const promise = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-null-code", stage: "executor", runtime: "claude-code" },
    });
    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-null-code",
      expect.any(String),
      "executor",
      "claude-code",
      1,
      expect.any(Number),
    );
  });

  it("creates the default spool directory (relative to cwd) when none is given", () => {
    const runner = new ProcessRunner("mock", makeLogger() as never);
    expect(runner).toBeInstanceOf(ProcessRunner);
    expect(existsSync(join(process.cwd(), ".foundry/processes"))).toBe(true);
    rmSync(join(process.cwd(), ".foundry"), { recursive: true, force: true });
  });

  it("rejects when the child process emits an 'error' event", async () => {
    const child = makeFakeChild(114);
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const promise = runner.execute({ command: "nope", args: [], cwd: "/tmp", timeoutMs: 5000 });
    const err = new Error("spawn ENOENT");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("spawn ENOENT");
  });

  it("logs the spawn and completion at info level", async () => {
    const child = makeFakeChild(115);
    vi.mocked(spawn).mockReturnValue(child as never);
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, makeSpoolDir());

    const promise = runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 5000 });
    child.emit("close", 0);
    await promise;

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", timeoutMs: 5000 }),
      "Spawning subprocess",
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", exitCode: 0 }),
      "Process completed",
    );
  });
});

describe("ProcessRunner (real mode) — timeout handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends SIGTERM at the timeout, escalates to SIGKILL after the grace period if still not killed, and rejects with AgentTimeoutError", async () => {
    const child = makeFakeChild(201);
    // Simulate a process that ignores SIGTERM (killed stays false).
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const promise = runner.execute({ command: "stuck", args: [], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    expect(child.kill).toHaveBeenCalledTimes(2);

    child.emit("close", 137);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("does not escalate to SIGKILL if the child reports killed:true after SIGTERM", async () => {
    const child = makeFakeChild(202);
    child.kill.mockImplementation(() => {
      child.killed = true;
    });
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const promise = runner.execute({ command: "stuck", args: [], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledTimes(1);

    child.emit("close", 137);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("includes the runtime/stage label in the timeout error when a context is given", async () => {
    const child = makeFakeChild(203);
    vi.mocked(spawn).mockReturnValue(child as never);
    const spoolDir = makeSpoolDir();
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({
      command: "stuck",
      args: [],
      cwd: "/tmp",
      timeoutMs: 1000,
      context: { runId: "run-9", stage: "executor", runtime: "claude-code" },
    });

    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    child.emit("close", 137);

    try {
      await promise;
      throw new Error("expected rejection");
    } catch (err) {
      expect(err).toBeInstanceOf(AgentTimeoutError);
      expect((err as AgentTimeoutError).agent).toBe("claude-code/executor");
    }
  });

  it("does not resolve successfully when the timer fires before close (resolves to a rejection, not a success value)", async () => {
    const child = makeFakeChild(204);
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, makeSpoolDir());

    const promise = runner.execute({ command: "stuck", args: [], cwd: "/tmp", timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    child.emit("close", 0); // even a "successful" exit code after timeout should still reject

    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });
});

describe("ProcessRunner (real mode) — process tracking with context", () => {
  let spoolDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    spoolDir = makeSpoolDir();
  });

  it("tracks an active process, writes a manifest, and emits started/output/completed events", async () => {
    const child = makeFakeChild(301);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "claude",
      args: ["--print"],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    expect(emitter.emitProcessStarted).toHaveBeenCalledTimes(1);
    const [runId, processId, stage, runtime, command] =
      emitter.emitProcessStarted.mock.calls[0]!;
    expect(runId).toBe("run-1");
    expect(stage).toBe("executor");
    expect(runtime).toBe("claude-code");
    expect(command).toBe("claude");
    expect(typeof processId).toBe("string");

    // getActiveProcesses reflects the tracked process
    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      id: processId,
      pid: 301,
      command: "claude",
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
    });
    expect(typeof active[0]!.elapsedMs).toBe("number");

    // Manifest file written to the spool dir
    const manifestFiles = readdirSync(spoolDir).filter((f) => f.endsWith(".json"));
    expect(manifestFiles).toHaveLength(1);
    const manifest = JSON.parse(readFileSync(join(spoolDir, manifestFiles[0]!), "utf-8")) as {
      id: string;
      pid: number;
      runId: string;
      stage: string;
      completedAt?: string;
    };
    expect(manifest.id).toBe(processId);
    expect(manifest.pid).toBe(301);
    expect(manifest.completedAt).toBeUndefined();

    // Output is buffered and surfaced through getProcessOutput while active
    child.stdout.emit("data", Buffer.from("partial output"));
    expect(runner.getProcessOutput(processId)).toBe("partial output");
    expect(emitter.emitProcessOutput).toHaveBeenCalledWith("run-1", processId, "partial output");

    child.emit("close", 0);
    await promise;

    // Process is no longer active after completion
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId, exitCode: 0, runId: "run-1" }),
      "Agent process completed",
    );

    const updatedManifest = JSON.parse(
      readFileSync(join(spoolDir, manifestFiles[0]!), "utf-8"),
    ) as { completedAt?: string; exitCode?: number };
    expect(updatedManifest.completedAt).toBeDefined();
    expect(updatedManifest.exitCode).toBe(0);

    // Output is now served from the persisted log file instead of memory
    await flush();
    expect(runner.getProcessOutput(processId)).toContain("partial output");
  });

  it("still buffers output (without emitting dashboard events) when no emitter is configured", async () => {
    const child = makeFakeChild(309);
    vi.mocked(spawn).mockReturnValue(child as never);
    // No emitter passed in at all.
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);

    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-no-emitter", stage: "executor", runtime: "claude-code" },
    });

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    const processId = active[0]!.id;

    expect(() => child.stdout.emit("data", Buffer.from("no emitter output"))).not.toThrow();
    expect(runner.getProcessOutput(processId)).toBe("no emitter output");

    child.emit("close", 0);
    await expect(promise).resolves.toMatchObject({ exitCode: 0 });
  });

  it("does not track, emit, or write a manifest when no context is given", async () => {
    const child = makeFakeChild(302);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 5000 });

    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(readdirSync(spoolDir).filter((f) => f.endsWith(".json"))).toHaveLength(0);

    child.emit("close", 0);
    await promise;

    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
  });

  it("does not track when context is given but the child has no pid", async () => {
    const child = makeFakeChild(303);
    // Simulate spawn failing to allocate a pid (e.g. ENOENT before OS assigns one)
    (child as unknown as { pid: number | undefined }).pid = undefined;
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "echo",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-2", stage: "executor", runtime: "claude-code" },
    });

    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(0);

    child.emit("close", 0);
    await promise;
  });

  it("throttles process:output emissions but keeps appending to the rolling buffer", async () => {
    const child = makeFakeChild(304);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);
    vi.useFakeTimers();
    try {
      const start = new Date("2026-01-01T00:00:00.000Z");
      vi.setSystemTime(start);

      const promise = runner.execute({
        command: "claude",
        args: [],
        cwd: "/tmp",
        timeoutMs: 999_999,
        context: { runId: "run-3", stage: "executor", runtime: "claude-code" },
      });

      const processId = emitter.emitProcessStarted.mock.calls[0]![1] as string;

      child.stdout.emit("data", Buffer.from("chunk-1"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

      // Within the 250ms throttle window: buffered but not re-emitted
      vi.setSystemTime(new Date(start.getTime() + 100));
      child.stdout.emit("data", Buffer.from("chunk-2"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);
      expect(runner.getProcessOutput(processId)).toBe("chunk-1chunk-2");

      // Past the throttle window: emits again
      vi.setSystemTime(new Date(start.getTime() + 400));
      child.stdout.emit("data", Buffer.from("chunk-3"));
      expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);
      expect(emitter.emitProcessOutput).toHaveBeenLastCalledWith(
        "run-3",
        processId,
        "chunk-3",
      );

      child.emit("close", 0);
      await promise;
    } finally {
      vi.useRealTimers();
    }
  });

  it("truncates the emitted chunk to the last 500 chars but keeps the full text in the rolling buffer", async () => {
    const child = makeFakeChild(305);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-4", stage: "executor", runtime: "claude-code" },
    });
    const processId = emitter.emitProcessStarted.mock.calls[0]![1] as string;

    const bigChunk = "y".repeat(600);
    child.stdout.emit("data", Buffer.from(bigChunk));

    expect(emitter.emitProcessOutput).toHaveBeenCalledWith(
      "run-4",
      processId,
      bigChunk.slice(-500),
    );
    expect(runner.getProcessOutput(processId)).toBe(bigChunk);

    child.emit("close", 0);
    await promise;
  });

  it("trims the rolling buffer to ROLLING_BUFFER_MAX when output grows past it", async () => {
    const child = makeFakeChild(306);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);
    const MAX = 8 * 1024;

    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-5", stage: "executor", runtime: "claude-code" },
    });
    const processId = emitter.emitProcessStarted.mock.calls[0]![1] as string;

    child.stdout.emit("data", Buffer.from("a".repeat(MAX)));
    child.stdout.emit("data", Buffer.from("b".repeat(10)));

    const output = runner.getProcessOutput(processId)!;
    expect(output.length).toBe(MAX);
    expect(output.endsWith("b".repeat(10))).toBe(true);

    child.emit("close", 0);
    await promise;
  });

  it("silently tolerates a manifest file disappearing before cleanup runs", async () => {
    const child = makeFakeChild(307);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-6", stage: "executor", runtime: "claude-code" },
    });
    const processId = emitter.emitProcessStarted.mock.calls[0]![1] as string;
    rmSync(join(spoolDir, `${processId}.json`));

    child.emit("close", 0);
    await expect(promise).resolves.toMatchObject({ exitCode: 0 });
    // cleanupProcess's manifest update failed silently; completion event still fires
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-6",
      processId,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("cleans up (and rejects) via the error path when context is set and the child errors", async () => {
    const child = makeFakeChild(308);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    const promise = runner.execute({
      command: "claude",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-7", stage: "executor", runtime: "claude-code" },
    });
    const processId = emitter.emitProcessStarted.mock.calls[0]![1] as string;

    child.emit("error", new Error("died unexpectedly"));
    await expect(promise).rejects.toThrow("died unexpectedly");

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-7",
      processId,
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
  });
});

describe("ProcessRunner.getProcessOutput", () => {
  let spoolDir: string;

  beforeEach(() => {
    vi.clearAllMocks();
    spoolDir = makeSpoolDir();
  });

  it("returns null when there is no active entry and no log file on disk", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("nonexistent-process-id")).toBeNull();
  });

  it("returns the tail of a log file (capped to ROLLING_BUFFER_MAX) when the process is no longer active", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    const logPath = join(spoolDir, "old-process.log");
    const content = "z".repeat(9000);
    writeFileSync(logPath, content);

    const output = runner.getProcessOutput("old-process");
    expect(output).toHaveLength(8 * 1024);
    expect(output).toBe(content.slice(-8 * 1024));
  });

  it("returns null when the log path exists but cannot be read as a file (e.g. is a directory)", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    mkdirSync(join(spoolDir, "dir-process.log"));

    expect(runner.getProcessOutput("dir-process")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans", () => {
  let spoolDir: string;
  let killSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    spoolDir = makeSpoolDir();
  });

  afterEach(() => {
    killSpy?.mockRestore();
    vi.useRealTimers();
  });

  function writeManifest(overrides: Record<string, unknown> = {}) {
    const manifest = {
      id: "orphan-1",
      pid: 424242,
      command: "claude",
      args: ["--print"],
      runId: "run-orphan",
      stage: "executor",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: join(spoolDir, "orphan-1.log"),
      ...overrides,
    };
    writeFileSync(join(spoolDir, "orphan-1.json"), JSON.stringify(manifest, null, 2));
    return manifest;
  }

  it("returns silently without throwing when the spool directory cannot be read", () => {
    const runner = new ProcessRunner("real", makeLogger() as never, undefined, spoolDir);
    // Remove the directory out from under the runner to force readdirSync to fail.
    rmSync(spoolDir, { recursive: true, force: true });

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(existsSync(spoolDir)).toBe(false);
  });

  it("skips manifests that already have completedAt set", () => {
    writeManifest({ completedAt: new Date().toISOString() });
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    runner.rehydrateOrphans();

    expect(killSpy).not.toHaveBeenCalled();
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();
  });

  it("marks a manifest as crashed when its pid is no longer alive", () => {
    const manifest = writeManifest();
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: manifest.id, pid: manifest.pid }),
      "Orphaned agent process is dead, marking crashed",
    );
    expect(emitter.emitProcessStarted).not.toHaveBeenCalled();

    const updated = JSON.parse(readFileSync(join(spoolDir, "orphan-1.json"), "utf-8")) as {
      completedAt?: string;
      exitCode?: number;
      crashed?: boolean;
    };
    expect(updated.completedAt).toBeDefined();
    expect(updated.exitCode).toBe(-1);
    expect(updated.crashed).toBe(true);
  });

  it("rehydrates an alive orphan, emits processStarted, tracks it as active, and finalizes it once it disappears", async () => {
    const manifest = writeManifest();
    writeFileSync(manifest.logFile, "earlier output\n");

    let aliveCheckCount = 0;
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      aliveCheckCount += 1;
      // First call: the initial liveness check inside rehydrateOrphans (alive).
      // Every subsequent call: the periodic poll inside tailLogForOrphan (dead).
      if (aliveCheckCount === 1) return true as never;
      throw new Error("ESRCH");
    });
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    vi.useFakeTimers();
    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "orphan-1", pid: manifest.pid }),
      "Rehydrating orphaned agent process",
    );
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-orphan",
      "orphan-1",
      "executor",
      "claude-code",
      "claude",
    );

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({ id: "orphan-1", pid: manifest.pid, runId: "run-orphan" });
    expect(runner.getProcessOutput("orphan-1")).toBe("earlier output\n");

    // Advance past the 5s poll interval so the dead-pid branch fires and finalizes.
    await vi.advanceTimersByTimeAsync(5000);

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-orphan",
      "orphan-1",
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "orphan-1", pid: manifest.pid }),
      "Orphaned process has exited",
    );

    const updated = JSON.parse(readFileSync(join(spoolDir, "orphan-1.json"), "utf-8")) as {
      completedAt?: string;
      exitCode?: number;
    };
    expect(updated.completedAt).toBeDefined();
    expect(updated.exitCode).toBe(-1);
  });

  it("tails new output appended to the orphan's log file via fs.watch and re-emits it", async () => {
    const manifest = writeManifest();
    writeFileSync(manifest.logFile, "");

    killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, spoolDir);

    // Only fake the poll interval; leave real setTimeout/Date so the real
    // fs.watch callback (OS-level inotify) still fires normally.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    runner.rehydrateOrphans();

    const { appendFileSync } = await import("node:fs");
    appendFileSync(manifest.logFile, "freshly tailed output");

    // Give the real fs.watch callback a turn of the real event loop.
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(runner.getProcessOutput("orphan-1")).toBe("freshly tailed output");
    expect(emitter.emitProcessOutput).toHaveBeenCalledWith(
      "run-orphan",
      "orphan-1",
      "freshly tailed output",
    );
  });

  it("tolerates the manifest disappearing before finalizeOrphan can update it", async () => {
    const manifest = writeManifest();
    writeFileSync(manifest.logFile, "");

    let aliveCheckCount = 0;
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      aliveCheckCount += 1;
      if (aliveCheckCount === 1) return true as never;
      throw new Error("ESRCH");
    });
    const emitter = makeEmitter();
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    vi.useFakeTimers();
    runner.rehydrateOrphans();
    rmSync(join(spoolDir, "orphan-1.json"));

    await vi.advanceTimersByTimeAsync(5000);

    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-orphan",
      "orphan-1",
      "executor",
      "claude-code",
      -1,
      expect.any(Number),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "orphan-1" }),
      "Orphaned process has exited",
    );
  });

  it("logs a warning and continues when a manifest file contains invalid JSON", () => {
    writeFileSync(join(spoolDir, "broken.json"), "{ not valid json");
    const logger = makeLogger();
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });

  it("stringifies a non-Error value thrown while processing a manifest", () => {
    writeManifest();
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const parseSpy = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      throw "manifest is cursed";
    });
    try {
      expect(() => runner.rehydrateOrphans()).not.toThrow();
    } finally {
      parseSpy.mockRestore();
    }

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "orphan-1.json", error: "manifest is cursed" }),
      "Failed to process manifest",
    );
  });

  it("tolerates a still-starting orphan whose log file doesn't exist yet (rollingBuffer stays empty)", () => {
    // Deliberately do NOT create the .log file referenced by the manifest: both
    // the initial rollingBuffer read and tailLogForOrphan's own lastSize read
    // hit their "file may not exist yet" catch branches, and the subsequent
    // fs.watch() call (which requires the path to exist) surfaces as a
    // "Failed to process manifest" warning from the outer per-manifest catch.
    writeManifest();
    killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const logger = makeLogger();
    const emitter = makeEmitter();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    expect(emitter.emitProcessStarted).toHaveBeenCalledTimes(1);
    expect(runner.getProcessOutput("orphan-1")).toBe("");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "orphan-1.json" }),
      "Failed to process manifest",
    );
  });
});

afterEach(async () => {
  // Give any in-flight WriteStream opens/closes (createWriteStream is async)
  // a chance to settle before the spool directory disappears underneath them,
  // which would otherwise surface as an unhandled ENOENT error event.
  vi.useRealTimers();
  await new Promise((r) => setTimeout(r, 30));
  for (const dir of spoolDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  spoolDirs = [];
});
