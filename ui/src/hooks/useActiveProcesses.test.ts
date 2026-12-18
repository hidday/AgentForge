import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() },
}));

vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api } from "@/api/client.ts";
import { useSSE } from "./useSSE.ts";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};
const mockUseSSE = useSSE as unknown as ReturnType<typeof vi.fn>;

const PROC = {
  id: "p1",
  pid: 123,
  command: "cmd",
  runId: "run-1",
  stage: "Implementing",
  runtime: "claude",
  startedAt: "2024-01-01T00:00:00Z",
  elapsedMs: 0,
};

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts with no active processes and empty output", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.hasActive).toBe(false);
    expect(result.current.processes).toEqual([]);
    expect(result.current.output).toBe("");
    expect(result.current.activeProcessId).toBeNull();
  });

  it("loads the active process and its output on mount when one exists", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [PROC] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "hello" });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.activeProcessId).toBe("p1");
    await waitFor(() => expect(result.current.output).toBe("hello"));
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1");
  });

  it("tolerates the process output fetch failing (process may have just ended)", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [PROC] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("");
  });

  it("tolerates the initial process list fetch failing (server may be restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("discards the process list fetch result if unmounted before it resolves", async () => {
    let resolveList!: (v: { processes: typeof PROC[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((res) => {
        resolveList = res;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("run-1"));
    unmount();

    await act(async () => {
      resolveList({ processes: [PROC] });
    });

    expect(result.current.processes).toEqual([]);
  });

  it("discards the process output fetch result if unmounted before it resolves", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [PROC] });
    let resolveOutput!: (v: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((res) => {
        resolveOutput = res;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));
    unmount();

    await act(async () => {
      resolveOutput({ processId: "p1", output: "late output" });
    });

    expect(result.current.output).toBe("");
  });

  it("adds a process and clears output on a process:started SSE event for this run", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: Record<string, unknown>) => void;
    act(() => {
      sseHandler({
        type: "process:started",
        runId: "run-1",
        processId: "p2",
        command: "run",
        stage: "Implementing",
        runtime: "codex",
      });
    });

    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe("p2");
    expect(result.current.output).toBe("");
    expect(result.current.processes[0]).toMatchObject({
      id: "p2",
      command: "run",
      stage: "Implementing",
      runtime: "codex",
    });
  });

  it("defaults missing optional fields on a minimal process:started SSE event", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: Record<string, unknown>) => void;
    act(() => {
      sseHandler({ type: "process:started", runId: "run-1" });
    });

    const added = result.current.processes[0]!;
    expect(added.id).toBe("");
    expect(added.command).toBe("");
    expect(added.stage).toBe("");
    expect(added.runtime).toBe("");
    expect(typeof added.startedAt).toBe("string");
    expect(added.startedAt.length).toBeGreaterThan(0);
  });

  it("appends output chunks on process:output events and caps the buffer at 8192 chars", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: Record<string, unknown>) => void;
    act(() => {
      sseHandler({ type: "process:output", runId: "run-1", chunk: "abc" });
    });
    expect(result.current.output).toBe("abc");

    const bigChunk = "x".repeat(9000);
    act(() => {
      sseHandler({ type: "process:output", runId: "run-1", chunk: bigChunk });
    });
    expect(result.current.output.length).toBe(8192);
    expect(result.current.output).toBe(("abc" + bigChunk).slice(-8192));
  });

  it("ignores a process:output event with an empty chunk", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: Record<string, unknown>) => void;
    act(() => {
      sseHandler({ type: "process:output", runId: "run-1", chunk: "" });
    });
    expect(result.current.output).toBe("");
  });

  it("removes the matching process on a process:completed SSE event", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [PROC] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "" });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: Record<string, unknown>) => void;
    act(() => {
      sseHandler({ type: "process:completed", runId: "run-1", processId: "p1" });
    });

    expect(result.current.hasActive).toBe(false);
    expect(result.current.processes).toEqual([]);
  });

  it("ignores SSE events for a different run id", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: Record<string, unknown>) => void;
    act(() => {
      sseHandler({ type: "process:started", runId: "other-run", processId: "p9" });
    });

    expect(result.current.processes).toEqual([]);
  });
});
