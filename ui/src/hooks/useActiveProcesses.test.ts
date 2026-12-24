import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import type { DashboardEvent } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() },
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

import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

function fireSSE(event: DashboardEvent) {
  act(() => sseCallback!(event));
}

const activeProcess = {
  id: "p1",
  pid: 123,
  command: "claude",
  runId: "r1",
  stage: "Implementing",
  runtime: "claude-code",
  startedAt: "2024-01-01T00:00:00Z",
  elapsedMs: 0,
};

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = null;
  });

  it("starts with no active processes and empty output when there are none", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("r1"));
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(result.current.output).toBe("");
  });

  it("loads existing output for an already-active process on mount", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "hello\n" });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("hello\n");
    expect(result.current.activeProcessId).toBe("p1");
  });

  it("tolerates the process having already ended by the time output is requested", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("");
  });

  it("tolerates the initial processes fetch failing (server restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("server down"));
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.hasActive).toBe(false);
  });

  it("adds a process and resets output on a process:started SSE event for this run", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({
      type: "process:started",
      runId: "r1",
      processId: "p2",
      command: "codex",
      stage: "Planning",
      runtime: "codex",
    });

    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe("p2");
    expect(result.current.output).toBe("");
  });

  it("appends output chunks from process:output events, up to the 8192-char trailing window", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:output", runId: "r1", chunk: "first " });
    fireSSE({ type: "process:output", runId: "r1", chunk: "second" });
    expect(result.current.output).toBe("first second");

    // A very large chunk forces truncation to the trailing 8192 chars.
    const bigChunk = "x".repeat(9000);
    fireSSE({ type: "process:output", runId: "r1", chunk: bigChunk });
    expect(result.current.output.length).toBe(8192);
  });

  it("removes the process on a process:completed event matching its id", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "" });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));

    fireSSE({ type: "process:completed", runId: "r1", processId: "p1" });
    expect(result.current.hasActive).toBe(false);
    expect(result.current.processes).toEqual([]);
  });

  it("defaults missing optional fields on a process:started event to empty strings", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:started", runId: "r1" });

    expect(result.current.processes).toEqual([
      {
        id: "",
        pid: 0,
        command: "",
        runId: "r1",
        stage: "",
        runtime: "",
        startedAt: expect.any(String),
        elapsedMs: 0,
      },
    ]);
  });

  it("discards the initial fetch results if the hook unmounts before they resolve", async () => {
    let resolveProcesses!: (v: { processes: typeof activeProcess[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((res) => {
        resolveProcesses = res;
      }),
    );
    const { result, unmount } = renderHook(() => useActiveProcesses("r1"));
    unmount();

    await act(async () => {
      resolveProcesses({ processes: [activeProcess] });
      // Allow the (now-cancelled) effect's microtasks to settle.
      await Promise.resolve();
      await Promise.resolve();
    });

    // State setters after unmount were skipped, so nothing throws and the
    // hook's last-known snapshot stays at its initial empty state.
    expect(result.current.hasActive).toBe(false);
  });

  it("discards a pending process-output fetch if the hook unmounts before it resolves", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    let resolveOutput!: (v: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((res) => {
        resolveOutput = res;
      }),
    );
    const { result, unmount } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getProcessOutput).toHaveBeenCalled());
    unmount();

    await act(async () => {
      resolveOutput({ processId: "p1", output: "late output" });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.output).toBe("");
  });

  it("ignores SSE events for a different run", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    fireSSE({ type: "process:started", runId: "other-run", processId: "p9" });
    expect(result.current.hasActive).toBe(false);
  });
});
