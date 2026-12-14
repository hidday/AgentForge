import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ActiveProcess } from "@/api/client.ts";
import type { DashboardEvent } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
  },
}));

let capturedHandler: ((event: DashboardEvent) => void) | null = null;
vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn((handler: (event: DashboardEvent) => void) => {
    capturedHandler = handler;
  }),
}));

import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

function makeProcess(id: string): ActiveProcess {
  return { id, pid: 1, command: "codex", runId: "run-1", stage: "executor", runtime: "codex" } as unknown as ActiveProcess;
}

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedHandler = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts with no processes, no active flag, and empty output", () => {
    mockApi.getActiveProcesses.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(result.current.output).toBe("");
    expect(result.current.activeProcessId).toBeNull();
  });

  it("loads existing active processes and the first process's output on mount", async () => {
    const proc = makeProcess("p1");
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockResolvedValue({ output: "hello" });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.processes).toEqual([proc]));
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1");
    await waitFor(() => expect(result.current.output).toBe("hello"));
    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe("p1");
  });

  it("does not fetch process output when there are no active processes", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(false));
    expect(mockApi.getProcessOutput).not.toHaveBeenCalled();
    expect(result.current.activeProcessId).toBeNull();
  });

  it("silently swallows a getActiveProcesses failure (server may be restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("ECONNREFUSED"));
    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("silently swallows a getProcessOutput failure (process may have just ended)", async () => {
    const proc = makeProcess("p1");
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("process not found"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.processes).toEqual([proc]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current.output).toBe("");
  });

  it("does not update state after unmount (guards against act warnings on stale async work)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    let resolveFn!: (v: { processes: ActiveProcess[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((resolve) => {
        resolveFn = resolve;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("run-1"));
    unmount();

    resolveFn({ processes: [makeProcess("p1")] });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const actWarning = errorSpy.mock.calls.some((args) =>
      String(args[0]).includes("not wrapped in act"),
    );
    expect(actWarning).toBe(false);
  });

  it("does not apply fetched output after unmount, even if the first fetch already succeeded", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const proc = makeProcess("p1");
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    let resolveOutput!: (v: { output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((resolve) => {
        resolveOutput = resolve;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.processes).toEqual([proc]));

    unmount();
    resolveOutput({ output: "late output" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const actWarning = errorSpy.mock.calls.some((args) =>
      String(args[0]).includes("not wrapped in act"),
    );
    expect(actWarning).toBe(false);
  });

  it("fills in empty-string defaults when a process:started event omits optional fields", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(false));

    capturedHandler?.({ type: "process:started", runId: "run-1" });

    await waitFor(() => expect(result.current.processes).toHaveLength(1));
    const entry = result.current.processes[0]!;
    expect(entry.id).toBe("");
    expect(entry.command).toBe("");
    expect(entry.stage).toBe("");
    expect(entry.runtime).toBe("");
    expect(typeof entry.startedAt).toBe("string");
  });

  it("adds a new process entry from a process:started SSE event and resets output", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(false));

    capturedHandler?.({
      type: "process:started",
      runId: "run-1",
      processId: "p2",
      command: "claude",
      stage: "executor",
      runtime: "claude",
    });

    await waitFor(() => expect(result.current.processes).toHaveLength(1));
    expect(result.current.processes[0]!.id).toBe("p2");
    expect(result.current.processes[0]!.command).toBe("claude");
    expect(result.current.output).toBe("");
    expect(result.current.activeProcessId).toBe("p2");
  });

  it("removes the process on a process:completed SSE event", async () => {
    const proc = makeProcess("p1");
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockResolvedValue({ output: "" });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.processes).toHaveLength(1));

    capturedHandler?.({ type: "process:completed", runId: "run-1", processId: "p1" });

    await waitFor(() => expect(result.current.processes).toHaveLength(0));
    expect(result.current.hasActive).toBe(false);
  });

  it("appends output chunks from process:output SSE events", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(false));

    capturedHandler?.({ type: "process:output", runId: "run-1", chunk: "line 1\n" });
    capturedHandler?.({ type: "process:output", runId: "run-1", chunk: "line 2\n" });

    await waitFor(() => expect(result.current.output).toBe("line 1\nline 2\n"));
  });

  it("truncates accumulated output to the trailing 8192 characters", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(false));

    const bigChunk = "a".repeat(8192);
    capturedHandler?.({ type: "process:output", runId: "run-1", chunk: bigChunk });
    capturedHandler?.({ type: "process:output", runId: "run-1", chunk: "bbbb" });

    await waitFor(() => expect(result.current.output.length).toBe(8192));
    expect(result.current.output.endsWith("bbbb")).toBe(true);
    // The combined 8196-char buffer was trimmed down to the trailing 8192,
    // so the first 4 "a"s from the original chunk were dropped.
    expect(result.current.output).toBe("a".repeat(8188) + "bbbb");
  });

  it("ignores SSE events for a different runId", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(false));

    capturedHandler?.({ type: "process:started", runId: "other-run", processId: "px" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.current.processes).toEqual([]);
  });

  it("ignores a process:output event with no chunk", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(false));

    capturedHandler?.({ type: "process:output", runId: "run-1" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.current.output).toBe("");
  });
});
