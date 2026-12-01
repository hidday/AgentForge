import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import type { DashboardEvent } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
  },
}));

let sseCallback: ((event: DashboardEvent) => void) | null = null;
vi.mock("./useSSE.ts", async () => {
  const actual = await vi.importActual<typeof import("./useSSE.ts")>("./useSSE.ts");
  return {
    ...actual,
    useSSE: (cb: (event: DashboardEvent) => void) => {
      sseCallback = cb;
    },
  };
});

import { api } from "@/api/client.ts";
import { useActiveProcesses } from "./useActiveProcesses";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

function fireSSE(event: DashboardEvent) {
  act(() => {
    sseCallback?.(event);
  });
}

const process1 = {
  id: "proc-1",
  pid: 123,
  command: "run build",
  runId: "run-1",
  stage: "Implementing",
  runtime: "claude",
  startedAt: "2026-01-01T00:00:00.000Z",
  elapsedMs: 0,
};

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = null;
  });

  it("starts with no processes and empty output before the initial fetch resolves", () => {
    mockApi.getActiveProcesses.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(result.current.output).toBe("");
    expect(result.current.activeProcessId).toBeNull();
  });

  it("loads active processes and their output on mount", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: process1.id, output: "building..." });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.processes).toEqual([process1]));
    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe(process1.id);
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith(process1.id);
    await waitFor(() => expect(result.current.output).toBe("building..."));
  });

  it("leaves hasActive false and does not fetch output when there are no active processes", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(mockApi.getProcessOutput).not.toHaveBeenCalled();
  });

  it("swallows an error fetching the process list (server may be restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("swallows an error fetching process output (process may have just ended)", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.processes).toEqual([process1]));
    // output stays empty rather than throwing
    expect(result.current.output).toBe("");
  });

  it("does not apply a late response after the hook has unmounted (cancelled guard)", async () => {
    let resolveProcesses!: (v: { processes: typeof process1[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((res) => {
        resolveProcesses = res;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("run-1"));
    unmount();

    await act(async () => {
      resolveProcesses({ processes: [process1] });
      await Promise.resolve();
    });

    // state setters from the stale request must not have fired
    expect(result.current.processes).toEqual([]);
  });

  it("does not apply a late process-output response after unmount, even after the process list resolved first", async () => {
    let resolveOutput!: (v: { processId: string; output: string }) => void;
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((res) => {
        resolveOutput = res;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.processes).toEqual([process1]));

    unmount();

    await act(async () => {
      resolveOutput({ processId: process1.id, output: "late output" });
      await Promise.resolve();
    });

    expect(result.current.output).toBe("");
  });

  it("appends a process on a process:started SSE event for the same run and clears output", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({
      type: "process:started",
      runId: "run-1",
      processId: "proc-2",
      command: "npm test",
      stage: "Implementing",
      runtime: "claude",
      timestamp: "2026-01-02T00:00:00.000Z",
    });

    await waitFor(() => expect(result.current.processes).toHaveLength(1));
    expect(result.current.processes[0]).toMatchObject({
      id: "proc-2",
      pid: 0,
      command: "npm test",
      runId: "run-1",
      stage: "Implementing",
      runtime: "claude",
      startedAt: "2026-01-02T00:00:00.000Z",
      elapsedMs: 0,
    });
    expect(result.current.output).toBe("");
  });

  it("fills in defaults for a process:started event missing optional fields", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:started", runId: "run-1" });

    await waitFor(() => expect(result.current.processes).toHaveLength(1));
    const proc = result.current.processes[0];
    expect(proc.id).toBe("");
    expect(proc.command).toBe("");
    expect(proc.stage).toBe("");
    expect(proc.runtime).toBe("");
    expect(typeof proc.startedAt).toBe("string");
  });

  it("removes a process on a process:completed SSE event", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: process1.id, output: "" });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.processes).toEqual([process1]));

    fireSSE({ type: "process:completed", runId: "run-1", processId: process1.id });

    await waitFor(() => expect(result.current.processes).toEqual([]));
    expect(result.current.hasActive).toBe(false);
  });

  it("appends output chunks from process:output SSE events", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:output", runId: "run-1", chunk: "line 1\n" });
    fireSSE({ type: "process:output", runId: "run-1", chunk: "line 2\n" });

    await waitFor(() => expect(result.current.output).toBe("line 1\nline 2\n"));
  });

  it("truncates accumulated output to the last 8192 characters", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const chunkA = "a".repeat(5000);
    const chunkB = "b".repeat(9000);
    fireSSE({ type: "process:output", runId: "run-1", chunk: chunkA });
    fireSSE({ type: "process:output", runId: "run-1", chunk: chunkB });

    await waitFor(() => expect(result.current.output).toHaveLength(8192));
    // the b-chunk alone (9000 chars) is longer than the 8192 cap, so none of
    // the earlier a-chunk should survive the trim.
    expect(result.current.output).toBe("b".repeat(8192));
  });

  it("ignores an SSE event with an empty chunk string", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:output", runId: "run-1", chunk: "" });
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.output).toBe("");
  });

  it("ignores SSE events for a different runId", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:started", runId: "other-run", processId: "proc-x" });
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.processes).toEqual([]);
  });

  it("refetches independently when runId changes", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { rerender } = renderHook(({ id }) => useActiveProcesses(id), {
      initialProps: { id: "run-1" },
    });
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("run-1"));

    rerender({ id: "run-2" });
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("run-2"));
    expect(mockApi.getActiveProcesses).toHaveBeenCalledTimes(2);
  });
});
