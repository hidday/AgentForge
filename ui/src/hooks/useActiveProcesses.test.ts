import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api } from "@/api/client.ts";
import { useSSE, type DashboardEvent } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() },
}));
vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};
const mockUseSSE = useSSE as unknown as ReturnType<typeof vi.fn>;

function makeProcess(overrides: Record<string, unknown> = {}) {
  return {
    id: "proc-1",
    pid: 123,
    command: "pnpm test",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: "2026-01-01T00:00:00Z",
    elapsedMs: 0,
    ...overrides,
  };
}

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("starts with empty state", () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(result.current.output).toBe("");
    expect(result.current.activeProcessId).toBeNull();
  });

  it("loads active processes and their output on mount", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess()] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "proc-1", output: "hello" });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.activeProcessId).toBe("proc-1");
    expect(result.current.output).toBe("hello");
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("proc-1");
  });

  it("swallows getProcessOutput failures (process may have just ended)", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess()] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("");
  });

  it("swallows getActiveProcesses failures (server may be restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("server down"));
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.processes).toEqual([]);
  });

  it("does not throw when the fetch resolves after unmount", async () => {
    let resolveFn!: (v: { processes: unknown[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((resolve) => {
        resolveFn = resolve;
      }),
    );
    const { unmount } = renderHook(() => useActiveProcesses("run-1"));
    unmount();
    await act(async () => {
      resolveFn({ processes: [] });
    });
  });

  it("ignores SSE events for a different run", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    act(() => {
      handleSSE({ type: "process:started", runId: "run-2", processId: "proc-x" });
    });
    expect(result.current.processes).toEqual([]);
  });

  it("adds a process entry on process:started and resets output", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    act(() => {
      handleSSE({
        type: "process:started",
        runId: "run-1",
        processId: "proc-2",
        command: "pnpm build",
        stage: "Implementing",
        runtime: "codex",
        timestamp: "2026-02-01T00:00:00Z",
      });
    });

    expect(result.current.processes).toHaveLength(1);
    expect(result.current.processes[0]).toMatchObject({
      id: "proc-2",
      command: "pnpm build",
      stage: "Implementing",
      runtime: "codex",
    });
    expect(result.current.hasActive).toBe(true);
    expect(result.current.output).toBe("");
  });

  it("fills in defaults for process:started when optional fields are missing", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    act(() => {
      handleSSE({ type: "process:started", runId: "run-1" });
    });

    const proc = result.current.processes[0]!;
    expect(proc.id).toBe("");
    expect(proc.command).toBe("");
    expect(proc.stage).toBe("");
    expect(proc.runtime).toBe("");
    expect(typeof proc.startedAt).toBe("string");
  });

  it("removes the process on process:completed", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess()] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "proc-1", output: "" });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    act(() => {
      handleSSE({ type: "process:completed", runId: "run-1", processId: "proc-1" });
    });

    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
  });

  it("appends output chunks on process:output", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    act(() => {
      handleSSE({ type: "process:output", runId: "run-1", chunk: "a" });
    });
    act(() => {
      handleSSE({ type: "process:output", runId: "run-1", chunk: "b" });
    });

    expect(result.current.output).toBe("ab");
  });

  it("truncates buffered output to the last 8192 characters", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    const firstChunk = "x".repeat(8000);
    const secondChunk = "y".repeat(500);
    act(() => {
      handleSSE({ type: "process:output", runId: "run-1", chunk: firstChunk });
    });
    act(() => {
      handleSSE({ type: "process:output", runId: "run-1", chunk: secondChunk });
    });

    expect(result.current.output).toHaveLength(8192);
    expect(result.current.output.endsWith("y")).toBe(true);
  });

  it("ignores process:output events with an empty chunk", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;
    act(() => {
      handleSSE({ type: "process:output", runId: "run-1", chunk: "" });
    });

    expect(result.current.output).toBe("");
  });
});
