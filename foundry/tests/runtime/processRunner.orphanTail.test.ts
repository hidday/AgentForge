import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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

function makeFakeWriteStream() {
  return { write: vi.fn(), end: vi.fn() };
}

const MANIFEST = {
  id: "p-alive",
  pid: 999,
  command: "run-agent",
  runId: "run-9",
  stage: "executor",
  runtime: "claude-code",
  startedAt: "2024-01-01T00:00:00.000Z",
};

function rehydrateOneAliveOrphan(logger: ReturnType<typeof makeLogger>, emitter: Record<string, unknown>) {
  fsMock.readdirSync.mockReturnValue(["p-alive.json"]);
  fsMock.readFileSync.mockImplementation((path: string) => {
    if (String(path).endsWith(".json")) return JSON.stringify(MANIFEST);
    throw new Error("no log yet");
  });
  const watcher = { close: vi.fn() };
  fsMock.watch.mockReturnValue(watcher);
  vi.spyOn(process, "kill").mockImplementation(() => true);

  const runner = new ProcessRunner("real", logger as never, emitter as never, "/tmp/spool");
  runner.rehydrateOrphans();

  const watchCallback = fsMock.watch.mock.calls[0]![1] as () => void;
  return { runner, watcher, watchCallback };
}

beforeEach(() => {
  vi.clearAllMocks();
  fsMock.createWriteStream.mockImplementation(() => makeFakeWriteStream());
  fsMock.existsSync.mockReturnValue(false);
});

afterEach(() => {
  vi.useRealTimers();
  (process.kill as unknown as { mockRestore?: () => void }).mockRestore?.();
});

describe("ProcessRunner — tailLogForOrphan watch callback", () => {
  it("appends newly-written content and emits process output through the throttle", () => {
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { watchCallback } = rehydrateOneAliveOrphan(logger, emitter);

    fsMock.readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith(".json")) return JSON.stringify(MANIFEST);
      return "hello world";
    });

    watchCallback();

    expect(emitter.emitProcessOutput).toHaveBeenCalledWith("run-9", "p-alive", "hello world");
  });

  it("does nothing further when no new content has been appended since the last read", () => {
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { watchCallback } = rehydrateOneAliveOrphan(logger, emitter);

    fsMock.readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith(".json")) return JSON.stringify(MANIFEST);
      return ""; // same (empty) length as the initial read — no growth
    });

    watchCallback();

    expect(emitter.emitProcessOutput).not.toHaveBeenCalled();
  });

  it("swallows a readFileSync error inside the watch callback without throwing", () => {
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { watchCallback } = rehydrateOneAliveOrphan(logger, emitter);

    fsMock.readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith(".json")) return JSON.stringify(MANIFEST);
      throw new Error("transient read error");
    });

    expect(() => watchCallback()).not.toThrow();
    expect(emitter.emitProcessOutput).not.toHaveBeenCalled();
  });

  it("closes the watcher and returns early once the active process entry has already been removed", () => {
    // Force the process to look dead so the poll-interval path finalizes
    // (deletes) the active entry before the watcher fires again.
    vi.useFakeTimers();
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { runner, watcher, watchCallback } = rehydrateOneAliveOrphan(logger, emitter);

    (process.kill as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("ESRCH");
    });
    vi.advanceTimersByTime(5_000);
    expect(runner.getActiveProcesses()).toHaveLength(0);

    watchCallback();

    expect(watcher.close).toHaveBeenCalled();
  });
});

describe("ProcessRunner — orphan poll interval and finalizeOrphan", () => {
  it("keeps polling without finalizing while the orphaned process is still alive", () => {
    vi.useFakeTimers();
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { runner, watcher } = rehydrateOneAliveOrphan(logger, emitter);

    (process.kill as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => true);
    vi.advanceTimersByTime(5_000);

    expect(watcher.close).not.toHaveBeenCalled();
    expect(emitter.emitProcessCompleted).not.toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(1);
  });

  it("finalizes the orphan once the poll detects the process has died: updates the manifest, emits completion, and logs", () => {
    vi.useFakeTimers();
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { runner, watcher } = rehydrateOneAliveOrphan(logger, emitter);

    fsMock.readFileSync.mockImplementation((path: string) => {
      if (String(path).endsWith(".json")) return JSON.stringify(MANIFEST);
      throw new Error("no log");
    });

    (process.kill as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("ESRCH");
    });
    vi.advanceTimersByTime(5_000);

    expect(watcher.close).toHaveBeenCalled();
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(fsMock.writeFileSync).toHaveBeenCalled();
    const [, written] = fsMock.writeFileSync.mock.calls.at(-1)!;
    const writtenManifest = JSON.parse(written as string);
    expect(writtenManifest.exitCode).toBe(-1);
    expect(writtenManifest.completedAt).toBeDefined();
    expect(emitter.emitProcessCompleted).toHaveBeenCalledWith("run-9", "p-alive", "executor", "claude-code", -1, expect.any(Number));
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ processId: "p-alive", pid: 999 }),
      "Orphaned process has exited",
    );
  });

  it("best-effort swallows a manifest read/write error during finalization", () => {
    vi.useFakeTimers();
    const logger = makeLogger();
    const emitter = { emitProcessStarted: vi.fn(), emitProcessOutput: vi.fn(), emitProcessCompleted: vi.fn() };
    const { runner } = rehydrateOneAliveOrphan(logger, emitter);

    fsMock.readFileSync.mockImplementation(() => {
      throw new Error("manifest gone");
    });
    (process.kill as unknown as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error("ESRCH");
    });

    expect(() => vi.advanceTimersByTime(5_000)).not.toThrow();
    expect(runner.getActiveProcesses()).toHaveLength(0);
    expect(emitter.emitProcessCompleted).toHaveBeenCalled();
  });
});
