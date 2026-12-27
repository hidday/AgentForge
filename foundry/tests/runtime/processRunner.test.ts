import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { ProcessRunner } from "../../src/runtime/processRunner.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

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

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  stdin = { write: vi.fn(), end: vi.fn() };
  pid: number | undefined;
  killed = false;
  kill = vi.fn((_signal?: string) => true);

  constructor(pid: number | undefined = 4321) {
    super();
    this.pid = pid;
  }
}

let spoolDir: string;

beforeEach(() => {
  spoolDir = fs.mkdtempSync(path.join(os.tmpdir(), "foundry-processrunner-test-"));
});

afterEach(async () => {
  vi.useRealTimers();
  // Log writes (fs.createWriteStream) flush asynchronously after a process's
  // entry is cleaned up; give pending I/O a chance to settle before the spool
  // directory is removed, so a delayed flush doesn't throw an unhandled ENOENT.
  await new Promise((resolve) => setTimeout(resolve, 20));
  fs.rmSync(spoolDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("ProcessRunner (mode: mock)", () => {
  it("throws when mock mode is enabled but no mock handler has been configured", async () => {
    const runner = new ProcessRunner("mock", makeMockLogger() as never, undefined, spoolDir);

    await expect(
      runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and logs a debug line with the invocation details", async () => {
    const logger = makeMockLogger();
    const runner = new ProcessRunner("mock", logger as never, undefined, spoolDir);
    const handlerResult: ProcessResult = {
      stdout: "out",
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
  });
});

describe("ProcessRunner (mode: real) — success paths", () => {
  it("spawns with merged env/cwd/args and stdio pipes, resolving with concatenated stdout/stderr on close", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const resultPromise = runner.execute({
      command: "echo",
      args: ["hello"],
      cwd: "/some/dir",
      env: { FOO: "bar" },
      timeoutMs: 5000,
    });

    expect(spawn).toHaveBeenCalledWith(
      "echo",
      ["hello"],
      expect.objectContaining({
        cwd: "/some/dir",
        env: expect.objectContaining({ FOO: "bar" }),
        stdio: ["pipe", "pipe", "pipe"],
      }),
    );

    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("warn: x"));
    child.emit("close", 0);

    const result = await resultPromise;
    expect(result).toEqual({
      stdout: "hello world",
      stderr: "warn: x",
      exitCode: 0,
      durationMs: expect.any(Number),
      timedOut: false,
    });
    expect(child.stdin.end).toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ command: "echo", exitCode: 0 }),
      "Process completed",
    );
  });

  it("writes stdinData to the child's stdin and ends it when stdinData is provided", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({
      command: "cat",
      args: [],
      cwd: "/tmp",
      timeoutMs: 1000,
      stdinData: "hello stdin",
    });

    expect(child.stdin.write).toHaveBeenCalledWith("hello stdin");
    expect(child.stdin.end).toHaveBeenCalled();

    child.emit("close", 0);
    await p;
  });

  it("ends stdin without writing anything when no stdinData is provided", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({ command: "cat", args: [], cwd: "/tmp", timeoutMs: 1000 });

    expect(child.stdin.write).not.toHaveBeenCalled();
    expect(child.stdin.end).toHaveBeenCalled();

    child.emit("close", 0);
    await p;
  });

  it("resolves (rather than rejects) with a non-zero exit code", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({ command: "false", args: [], cwd: "/tmp", timeoutMs: 1000 });
    child.emit("close", 3);

    const result = await p;
    expect(result.exitCode).toBe(3);
  });

  it("defaults exitCode to 1 when the close event reports a null code", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({ command: "x", args: [], cwd: "/tmp", timeoutMs: 1000 });
    child.emit("close", null);

    const result = await p;
    expect(result.exitCode).toBe(1);
  });

  it("rejects with the underlying error when the child process emits an 'error' event", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({ command: "does-not-exist", args: [], cwd: "/tmp", timeoutMs: 1000 });
    const spawnError = new Error("spawn ENOENT");
    child.emit("error", spawnError);

    await expect(p).rejects.toBe(spawnError);
  });
});

describe("ProcessRunner (mode: real) — timeout handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("sends SIGTERM once timeoutMs elapses, then escalates to SIGKILL after a 5s grace period if still alive", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    const p = runner.execute({ command: "sleep", args: ["999"], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenNthCalledWith(1, "SIGTERM");

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenNthCalledWith(2, "SIGKILL");

    child.emit("close", null);
    await expect(p).rejects.toBeInstanceOf(AgentTimeoutError);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ command: "sleep", timeoutMs: 1000 }),
      "Process timed out",
    );
  });

  it("does not escalate to SIGKILL if the child is already marked killed within the grace period", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({ command: "sleep", args: ["999"], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledTimes(1);
    child.killed = true;

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledTimes(1);

    child.emit("close", null);
    await expect(p).rejects.toBeInstanceOf(AgentTimeoutError);
  });

  it("includes the runtime/stage label in the timeout error when a context was provided", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({
      command: "claude",
      args: [],
      cwd: "/tmp",
      timeoutMs: 1000,
      context: { runId: "r1", stage: "planner", runtime: "claude-code" },
    });

    await vi.advanceTimersByTimeAsync(1000);
    child.emit("close", null);

    const err = (await p.catch((e: unknown) => e)) as AgentTimeoutError;
    expect(err).toBeInstanceOf(AgentTimeoutError);
    expect(err.agent).toBe("claude-code/planner");
    expect(err.timeoutMs).toBe(1000);
  });
});

describe("ProcessRunner (mode: real) — process tracking with context", () => {
  it("creates a manifest and active entry, emits process:started, then cleans up and emits process:completed on close", async () => {
    const child = new FakeChild(5555);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    const p = runner.execute({
      command: "claude",
      args: ["--print"],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "planner", runtime: "claude-code" },
    });

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    const processId = active[0]!.id;
    expect(active[0]).toMatchObject({
      pid: 5555,
      command: "claude",
      runId: "run-1",
      stage: "planner",
      runtime: "claude-code",
    });
    expect(active[0]!.elapsedMs).toBeGreaterThanOrEqual(0);

    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "planner",
      "claude-code",
      "claude",
    );

    const manifestPath = path.join(spoolDir, `${processId}.json`);
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      id: processId,
      pid: 5555,
      runId: "run-1",
      stage: "planner",
      runtime: "claude-code",
    });
    expect(manifest.completedAt).toBeUndefined();

    child.stdout.emit("data", Buffer.from("hello"));
    child.emit("close", 0);
    await p;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    const updatedManifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8")) as Record<
      string,
      unknown
    >;
    expect(updatedManifest.completedAt).toEqual(expect.any(String));
    expect(updatedManifest.exitCode).toBe(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      processId,
      "planner",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("does not track an active process or write a manifest when no context is provided", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 });
    expect(runner.getActiveProcesses()).toHaveLength(0);

    child.emit("close", 0);
    await p;

    expect(fs.readdirSync(spoolDir)).toHaveLength(0);
  });

  it("best-effort-swallows a missing manifest file when finalizing on close", async () => {
    const child = new FakeChild(6666);
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const p = runner.execute({
      command: "claude",
      args: ["--print"],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-2", stage: "planner", runtime: "claude-code" },
    });

    const processId = runner.getActiveProcesses()[0]!.id;
    fs.rmSync(path.join(spoolDir, `${processId}.json`));

    child.emit("close", 0);
    await expect(p).resolves.toMatchObject({ exitCode: 0 });

    // Manifest update was best-effort-skipped, but process:completed still fires.
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-2",
      processId,
      "planner",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("does not track an active process when the child has no pid", async () => {
    const child = new FakeChild();
    child.pid = undefined;
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({
      command: "echo",
      args: [],
      cwd: "/tmp",
      timeoutMs: 1000,
      context: { runId: "r", stage: "s", runtime: "t" },
    });
    expect(runner.getActiveProcesses()).toHaveLength(0);

    child.emit("close", 0);
    await p;
  });
});

describe("ProcessRunner — rolling output buffer & getProcessOutput", () => {
  it("truncates the in-memory rolling buffer to the most recent 8KB, exposed via getProcessOutput while active", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({
      command: "yes",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "r", stage: "s", runtime: "t" },
    });
    const processId = runner.getActiveProcesses()[0]!.id;

    child.stdout.emit("data", Buffer.from("[START_MARKER]" + "x".repeat(9000)));
    child.stdout.emit("data", Buffer.from("[TAIL_MARKER]"));

    const buffered = runner.getProcessOutput(processId);
    expect(buffered).not.toBeNull();
    expect(buffered!.length).toBeLessThanOrEqual(8 * 1024);
    expect(buffered).not.toContain("[START_MARKER]");
    expect(buffered!.endsWith("[TAIL_MARKER]")).toBe(true);

    child.emit("close", 0);
    await p;
  });

  it("returns null for an unknown process id with no log file on disk", () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);
    expect(runner.getProcessOutput("does-not-exist")).toBeNull();
  });

  it("reads the on-disk log tail (last 8KB) for a process id that is no longer active", () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);
    const id = "historical-id";
    fs.writeFileSync(path.join(spoolDir, `${id}.log`), "x".repeat(9000) + "[END]");

    const content = runner.getProcessOutput(id);
    expect(content).not.toBeNull();
    expect(content!.length).toBe(8 * 1024);
    expect(content!.endsWith("[END]")).toBe(true);
  });

  it("returns null when the log file exists but cannot be read as text (e.g. is a directory)", () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);
    const id = "not-readable";
    fs.mkdirSync(path.join(spoolDir, `${id}.log`));

    expect(runner.getProcessOutput(id)).toBeNull();
  });
});

describe("ProcessRunner — process:output emission throttling", () => {
  it("throttles process:output emission to roughly once per 250ms and truncates long chunks to 500 chars", async () => {
    vi.useFakeTimers();
    const base = new Date("2024-01-01T00:00:00.000Z");
    vi.setSystemTime(base);

    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);

    const p = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "r", stage: "s", runtime: "t" },
    });

    child.stdout.emit("data", Buffer.from("first chunk"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    child.stdout.emit("data", Buffer.from("second chunk, same tick"));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date(base.getTime() + 300));
    const longChunk = "Z".repeat(600);
    child.stdout.emit("data", Buffer.from(longChunk));
    expect(emitter.emitProcessOutput).toHaveBeenCalledTimes(2);
    const [, , chunkArg] = emitter.emitProcessOutput.mock.calls[1]!;
    expect(chunkArg).toHaveLength(500);
    expect(chunkArg).toBe(longChunk.slice(-500));

    child.emit("close", 0);
    await p;
  });

  it("does not emit process:output when no emitter was configured", async () => {
    const child = new FakeChild();
    vi.mocked(spawn).mockReturnValue(child as never);
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);

    const p = runner.execute({
      command: "x",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "r", stage: "s", runtime: "t" },
    });

    expect(() => child.stdout.emit("data", Buffer.from("chunk"))).not.toThrow();

    child.emit("close", 0);
    await p;
  });
});

describe("ProcessRunner.rehydrateOrphans()", () => {
  function writeManifest(id: string, overrides: Record<string, unknown> = {}) {
    const manifest = {
      id,
      pid: 12345,
      command: "claude",
      args: ["--print"],
      runId: "run-x",
      stage: "planner",
      runtime: "claude-code",
      startedAt: new Date().toISOString(),
      logFile: path.join(spoolDir, `${id}.log`),
      ...overrides,
    };
    fs.writeFileSync(path.join(spoolDir, `${id}.json`), JSON.stringify(manifest, null, 2));
    return manifest;
  }

  it("does nothing (no throw) when the spool directory cannot be read", () => {
    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);
    fs.rmSync(spoolDir, { recursive: true, force: true });

    expect(() => runner.rehydrateOrphans()).not.toThrow();
  });

  it("skips manifests that already have a completedAt timestamp", () => {
    const killSpy = vi.spyOn(process, "kill");
    writeManifest("done-1", { completedAt: new Date().toISOString() });
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    runner.rehydrateOrphans();

    expect(killSpy).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalledWith(
      expect.anything(),
      "Rehydrating orphaned agent process",
    );
  });

  it("logs a warning and continues past a manifest file with malformed JSON", () => {
    fs.writeFileSync(path.join(spoolDir, "bad.json"), "{ not valid json");
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "bad.json" }),
      "Failed to process manifest",
    );
  });

  it("marks a manifest as crashed when its pid is no longer alive", () => {
    vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });
    const manifest = writeManifest("dead-1");
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "dead-1", pid: manifest.pid }),
      "Orphaned agent process is dead, marking crashed",
    );
    const updated = JSON.parse(fs.readFileSync(path.join(spoolDir, "dead-1.json"), "utf-8")) as Record<
      string,
      unknown
    >;
    expect(updated.completedAt).toEqual(expect.any(String));
    expect(updated.exitCode).toBe(-1);
    expect(updated.crashed).toBe(true);
  });

  it("logs a 'Failed to process manifest' warning (without crashing) when an orphan's log file is missing entirely", () => {
    // fs.watch() throws synchronously for a path that doesn't exist, so a
    // missing log file surfaces through the per-manifest catch in
    // rehydrateOrphans rather than crashing the process.
    vi.spyOn(process, "kill").mockImplementation(() => true as never);
    writeManifest("alive-no-log-at-all");
    const logPath = path.join(spoolDir, "alive-no-log-at-all.log");
    expect(fs.existsSync(logPath)).toBe(false);

    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, spoolDir);

    expect(() => runner.rehydrateOrphans()).not.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "alive-no-log-at-all.json" }),
      "Failed to process manifest",
    );
  });

  it("tails new content written to an orphan's log file into its rolling buffer", async () => {
    vi.spyOn(process, "kill").mockImplementation(() => true as never);
    writeManifest("alive-tail-1");
    const logPath = path.join(spoolDir, "alive-tail-1.log");
    fs.writeFileSync(logPath, "initial log content\n");

    const runner = new ProcessRunner("real", makeMockLogger() as never, undefined, spoolDir);
    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses().map((p) => p.id)).toContain("alive-tail-1");

    fs.appendFileSync(logPath, "[NEW_TAIL_CHUNK]");

    // fs.watch delivers change events asynchronously via the real event loop;
    // poll briefly for the rolling buffer to pick up the appended content.
    const deadline = Date.now() + 2000;
    let output: string | null = null;
    while (Date.now() < deadline) {
      output = runner.getProcessOutput("alive-tail-1");
      if (output?.includes("[NEW_TAIL_CHUNK]")) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    expect(output).toContain("[NEW_TAIL_CHUNK]");
  });

  it("closes the watcher without touching state once the active entry is already gone", async () => {
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    writeManifest("alive-tail-2");
    const logPath = path.join(spoolDir, "alive-tail-2.log");
    fs.writeFileSync(logPath, "initial\n");

    const emitter = makeMockEmitter();
    const runner = new ProcessRunner("real", makeMockLogger() as never, emitter as never, spoolDir);
    runner.rehydrateOrphans();
    expect(runner.getActiveProcesses().map((p) => p.id)).toContain("alive-tail-2");

    // Simulate the orphan dying: the next poll tick (real 5s interval) would
    // normally detect this, but we finalize directly here by making the next
    // kill() check throw and letting the already-scheduled watcher fire
    // afterwards to exercise the "entry already removed" branch.
    killSpy.mockImplementation(() => {
      throw new Error("ESRCH");
    });
    await new Promise((resolve) => setTimeout(resolve, 5100));

    expect(runner.getActiveProcesses().map((p) => p.id)).not.toContain("alive-tail-2");

    // A further write after the entry has been cleaned up must not throw and
    // must not resurrect any state.
    expect(() => fs.appendFileSync(logPath, "[AFTER_DEATH]")).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(runner.getActiveProcesses()).toHaveLength(0);
  }, 10000);

  it("rehydrates a live orphan into the active-process map and finalizes it once the process later dies", async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true as never);
    const manifest = writeManifest("alive-1");
    fs.writeFileSync(path.join(spoolDir, "alive-1.log"), "existing log content\n");

    const emitter = makeMockEmitter();
    const logger = makeMockLogger();
    const runner = new ProcessRunner("real", logger as never, emitter as never, spoolDir);

    runner.rehydrateOrphans();

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "alive-1", pid: manifest.pid, stage: "planner" }),
      "Rehydrating orphaned agent process",
    );
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-x",
      "alive-1",
      "planner",
      "claude-code",
      "claude",
    );
    expect(runner.getActiveProcesses().map((p) => p.id)).toContain("alive-1");

    killSpy.mockImplementation(() => {
      throw new Error("ESRCH");
    });

    await vi.advanceTimersByTimeAsync(5_000);

    expect(runner.getActiveProcesses().map((p) => p.id)).not.toContain("alive-1");
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-x",
      "alive-1",
      "planner",
      "claude-code",
      -1,
      expect.any(Number),
    );
    const updated = JSON.parse(
      fs.readFileSync(path.join(spoolDir, "alive-1.json"), "utf-8"),
    ) as Record<string, unknown>;
    expect(updated.exitCode).toBe(-1);
    expect(updated.completedAt).toEqual(expect.any(String));
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "alive-1" }),
      "Orphaned process has exited",
    );
  });
});
