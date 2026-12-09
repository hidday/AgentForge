import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";
import { AgentTimeoutError } from "../../src/utils/errors.js";

const fsMock = vi.hoisted(() => ({
  mkdirSync: vi.fn(),
  createWriteStream: vi.fn(),
  readFileSync: vi.fn(),
  readdirSync: vi.fn(),
  writeFileSync: vi.fn(),
  existsSync: vi.fn(),
  watch: vi.fn(),
}));

vi.mock("node:fs", () => fsMock);

const childProcessMock = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => childProcessMock);

const { ProcessRunner } = await import("../../src/runtime/processRunner.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

class FakeChildProcess extends EventEmitter {
  pid = 4242;
  killed = false;
  stdin = { write: vi.fn(), end: vi.fn() };
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn((_signal?: string) => {
    this.killed = true;
  });
}

function makeFakeWriteStream() {
  return { write: vi.fn(), end: vi.fn() };
}

beforeEach(() => {
  vi.clearAllMocks();
  fsMock.createWriteStream.mockImplementation(() => makeFakeWriteStream());
  fsMock.existsSync.mockReturnValue(false);
  fsMock.readFileSync.mockImplementation(() => {
    throw new Error("ENOENT");
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("ProcessRunner — construction", () => {
  it("ensures the spool directory exists on construction", () => {
    new ProcessRunner("mock", makeLogger() as never, undefined, "/tmp/spool-dir");
    expect(fsMock.mkdirSync).toHaveBeenCalledWith(expect.stringContaining("spool-dir"), {
      recursive: true,
    });
  });
});

describe("ProcessRunner — mock mode", () => {
  it("throws if execute() is called without a mock handler configured", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, "/tmp/spool");
    await expect(
      runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 1000 }),
    ).rejects.toThrow("Mock mode enabled but no mock handler configured");
  });

  it("delegates to the configured mock handler and returns its result", async () => {
    const runner = new ProcessRunner("mock", makeLogger() as never, undefined, "/tmp/spool");
    const handlerResult = { stdout: "ok", stderr: "", exitCode: 0, durationMs: 1, timedOut: false };
    runner.setMockHandler(vi.fn().mockResolvedValue(handlerResult));

    const result = await runner.execute({ command: "echo", args: ["hi"], cwd: "/tmp", timeoutMs: 1000 });

    expect(result).toEqual(handlerResult);
  });
});

describe("ProcessRunner — real mode, execute() happy path", () => {
  it("resolves with stdout/stderr/exitCode collected from the subprocess", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({
      command: "echo",
      args: ["hello"],
      cwd: "/tmp",
      timeoutMs: 5000,
    });

    child.stdout.emit("data", Buffer.from("hello "));
    child.stdout.emit("data", Buffer.from("world"));
    child.stderr.emit("data", Buffer.from("a warning"));
    child.emit("close", 0);

    const result = await promise;
    expect(result.stdout).toBe("hello world");
    expect(result.stderr).toBe("a warning");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it("defaults exitCode to 1 when the process closes with a null code", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 5000 });

    child.emit("close", null);

    const result = await promise;
    expect(result.exitCode).toBe(1);
  });

  it("writes stdinData to the child's stdin and ends it", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({
      command: "cat",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      stdinData: "input data",
    });

    expect(child.stdin.write).toHaveBeenCalledWith("input data");
    expect(child.stdin.end).toHaveBeenCalled();

    child.emit("close", 0);
    await promise;
  });

  it("rejects with the raw error when the child process emits 'error'", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({ command: "nope", args: [], cwd: "/tmp", timeoutMs: 5000 });

    const err = new Error("spawn ENOENT");
    child.emit("error", err);

    await expect(promise).rejects.toThrow("spawn ENOENT");
  });
});

describe("ProcessRunner — real mode, timeout handling", () => {
  it("kills the process with SIGTERM and rejects with AgentTimeoutError when the timeout elapses", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({ command: "sleep", args: ["100"], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    // Process actually exits in response to SIGTERM before the SIGKILL escalation fires.
    child.emit("close", null);

    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("escalates to SIGKILL if the process is still not killed 5s after SIGTERM", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    // Simulate a process that ignores SIGTERM (kill() no-ops, killed stays false).
    child.kill = vi.fn();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({ command: "sleep", args: ["100"], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });

  it("does not escalate to SIGKILL if the process was already killed after SIGTERM", async () => {
    vi.useFakeTimers();
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({ command: "sleep", args: ["100"], cwd: "/tmp", timeoutMs: 1000 });

    await vi.advanceTimersByTimeAsync(1000);
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    // FakeChildProcess.kill() sets killed = true synchronously, simulating a cooperative exit.

    await vi.advanceTimersByTimeAsync(5000);
    expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");

    child.emit("close", null);
    await expect(promise).rejects.toThrow(AgentTimeoutError);
  });
});

describe("ProcessRunner — active process tracking with a context", () => {
  it("tracks an active process and reports it via getActiveProcesses() while running", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);
    const emitter = {
      emitProcessStarted: vi.fn(),
      emitProcessOutput: vi.fn(),
      emitProcessCompleted: vi.fn(),
    };

    const runner = new ProcessRunner("real", makeLogger() as never, emitter as never, "/tmp/spool");
    const promise = runner.execute({
      command: "run-agent",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    const active = runner.getActiveProcesses();
    expect(active).toHaveLength(1);
    expect(active[0]).toMatchObject({
      pid: 4242,
      command: "run-agent",
      runId: "run-1",
      stage: "executor",
      runtime: "claude-code",
    });
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-1",
      active[0]!.id,
      "executor",
      "claude-code",
      "run-agent",
    );

    child.emit("close", 0);
    await promise;

    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith(
      "run-1",
      active[0]!.id,
      "executor",
      "claude-code",
      0,
      expect.any(Number),
    );
  });

  it("returns an empty array from getActiveProcesses() when no context is supplied", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({ command: "echo", args: [], cwd: "/tmp", timeoutMs: 5000 });

    expect(runner.getActiveProcesses()).toHaveLength(0);

    child.emit("close", 0);
    await promise;
  });
});

describe("ProcessRunner.getProcessOutput()", () => {
  it("returns the in-memory rolling buffer for a currently active process", async () => {
    const child = new FakeChildProcess();
    childProcessMock.spawn.mockReturnValue(child);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const promise = runner.execute({
      command: "run-agent",
      args: [],
      cwd: "/tmp",
      timeoutMs: 5000,
      context: { runId: "run-1", stage: "executor", runtime: "claude-code" },
    });

    child.stdout.emit("data", Buffer.from("partial output so far"));
    const active = runner.getActiveProcesses();
    const output = runner.getProcessOutput(active[0]!.id);
    expect(output).toBe("partial output so far");

    child.emit("close", 0);
    await promise;
  });

  it("falls back to reading the on-disk log file for a finished process", () => {
    fsMock.existsSync.mockReturnValue(true);
    fsMock.readFileSync.mockReturnValue("logged output from disk");

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    const output = runner.getProcessOutput("some-finished-process-id");

    expect(output).toBe("logged output from disk");
  });

  it("returns null when neither an active entry nor a log file exists", () => {
    fsMock.existsSync.mockReturnValue(false);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    expect(runner.getProcessOutput("unknown-id")).toBeNull();
  });

  it("returns null when the log file exists but cannot be read", () => {
    fsMock.existsSync.mockReturnValue(true);
    fsMock.readFileSync.mockImplementation(() => {
      throw new Error("EACCES");
    });

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    expect(runner.getProcessOutput("unreadable-id")).toBeNull();
  });
});

describe("ProcessRunner.rehydrateOrphans()", () => {
  it("does nothing when the spool directory cannot be read", () => {
    fsMock.readdirSync.mockImplementation(() => {
      throw new Error("ENOENT");
    });
    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, "/tmp/spool");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(fsMock.readFileSync).not.toHaveBeenCalled();
  });

  it("skips manifests that are already marked completed", () => {
    fsMock.readdirSync.mockReturnValue(["done.json"]);
    fsMock.readFileSync.mockReturnValue(
      JSON.stringify({ id: "p1", pid: 1, command: "x", completedAt: "2024-01-01T00:00:00.000Z" }),
    );
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    runner.rehydrateOrphans();

    expect(killSpy).not.toHaveBeenCalled();
    killSpy.mockRestore();
  });

  it("rehydrates a manifest whose process is still alive, re-creating the active entry and emitting process-started", () => {
    const manifest = {
      id: "p-alive",
      pid: 999,
      command: "run-agent",
      runId: "run-9",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2024-01-01T00:00:00.000Z",
    };
    fsMock.readdirSync.mockReturnValue(["p-alive.json"]);
    fsMock.readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith(".json")) return JSON.stringify(manifest);
      throw new Error("no log yet");
    });
    fsMock.watch.mockReturnValue({ close: vi.fn() });
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => true);

    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const runner = new ProcessRunner("real", logger as never, emitter as never, "/tmp/spool");
    runner.rehydrateOrphans();

    expect(killSpy).toHaveBeenCalledWith(999, 0);
    expect(emitter.emitProcessStarted).toHaveBeenCalledWith(
      "run-9",
      "p-alive",
      "executor",
      "claude-code",
      "run-agent",
    );
    expect(runner.getActiveProcesses()).toHaveLength(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "p-alive", pid: 999 }),
      "Rehydrating orphaned agent process",
    );

    killSpy.mockRestore();
  });

  it("marks a manifest crashed and writes it back when the process is no longer alive", () => {
    const manifest = {
      id: "p-dead",
      pid: 888,
      command: "run-agent",
      runId: "run-9",
      stage: "executor",
      runtime: "claude-code",
      startedAt: "2024-01-01T00:00:00.000Z",
    };
    fsMock.readdirSync.mockReturnValue(["p-dead.json"]);
    fsMock.readFileSync.mockReturnValue(JSON.stringify(manifest));
    const killSpy = vi.spyOn(process, "kill").mockImplementation(() => {
      throw new Error("ESRCH");
    });

    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, "/tmp/spool");
    runner.rehydrateOrphans();

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "p-dead", pid: 888 }),
      "Orphaned agent process is dead, marking crashed",
    );
    expect(fsMock.writeFileSync).toHaveBeenCalled();
    const [, written] = fsMock.writeFileSync.mock.calls[0]!;
    const writtenManifest = JSON.parse(written as string);
    expect(writtenManifest.crashed).toBe(true);
    expect(writtenManifest.exitCode).toBe(-1);
    expect(writtenManifest.completedAt).toBeDefined();

    killSpy.mockRestore();
  });

  it("logs a warning and continues when a manifest file is malformed JSON", () => {
    fsMock.readdirSync.mockReturnValue(["broken.json"]);
    fsMock.readFileSync.mockReturnValue("{not valid json");

    const logger = makeLogger();
    const runner = new ProcessRunner("real", logger as never, undefined, "/tmp/spool");

    expect(() => runner.rehydrateOrphans()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ file: "broken.json" }),
      "Failed to process manifest",
    );
  });

  it("ignores non-.json files in the spool directory", () => {
    fsMock.readdirSync.mockReturnValue(["readme.txt", "notes.md"]);

    const runner = new ProcessRunner("real", makeLogger() as never, undefined, "/tmp/spool");
    runner.rehydrateOrphans();

    expect(fsMock.readFileSync).not.toHaveBeenCalled();
  });
});
