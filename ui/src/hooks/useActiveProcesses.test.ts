import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useActiveProcesses } from "./useActiveProcesses.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    MockEventSource.instances.push(this);
  }
  close() {}
}

const process1 = {
  id: "p1",
  pid: 123,
  command: "npm test",
  runId: "r1",
  stage: "Implementing",
  runtime: "claude",
  startedAt: "2026-01-01T00:00:00.000Z",
  elapsedMs: 0,
};

function emit(data: Record<string, unknown>) {
  const source = MockEventSource.instances[0]!;
  act(() => {
    source.onmessage!({ data: JSON.stringify(data) });
  });
}

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    vi.stubGlobal("EventSource", MockEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts with no processes and empty output", () => {
    mockApi.getActiveProcesses.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useActiveProcesses("r1"));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(result.current.output).toBe("");
    expect(result.current.activeProcessId).toBeNull();
  });

  it("loads active processes and their output on mount", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "running..." });

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(result.current.processes).toEqual([process1]));
    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe("p1");
    expect(result.current.output).toBe("running...");
    expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("r1");
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1");
  });

  it("does not fetch output when there are no active processes", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(mockApi.getProcessOutput).not.toHaveBeenCalled();
  });

  it("silently tolerates getActiveProcesses failing (server restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("down"));

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("silently tolerates getProcessOutput failing (process just ended)", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("not found"));

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(result.current.processes).toEqual([process1]));
    expect(result.current.output).toBe("");
  });

  it("does not update state after unmount while the initial fetch is pending", async () => {
    let resolveProcesses!: (value: { processes: typeof process1[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((resolve) => {
        resolveProcesses = resolve;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("r1"));
    unmount();

    await act(async () => {
      resolveProcesses({ processes: [process1] });
      await Promise.resolve();
    });

    expect(result.current.processes).toEqual([]);
  });

  it("does not update output after unmount while the process-output fetch is pending", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    let resolveOutput!: (value: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((resolve) => {
        resolveOutput = resolve;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1"));

    unmount();

    await act(async () => {
      resolveOutput({ processId: "p1", output: "late output" });
      await Promise.resolve();
    });

    expect(result.current.output).toBe("");
  });

  it("falls back to an empty id when a process:started event has no processId", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    emit({ type: "process:started", runId: "r1" });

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

  it("adds a process on a process:started SSE event for the same run", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    emit({
      type: "process:started",
      runId: "r1",
      processId: "p2",
      command: "pnpm build",
      stage: "Implementing",
      runtime: "claude",
      timestamp: "2026-02-01T00:00:00.000Z",
    });

    expect(result.current.processes).toEqual([
      {
        id: "p2",
        pid: 0,
        command: "pnpm build",
        runId: "r1",
        stage: "Implementing",
        runtime: "claude",
        startedAt: "2026-02-01T00:00:00.000Z",
        elapsedMs: 0,
      },
    ]);
    expect(result.current.output).toBe("");
  });

  it("ignores process:started events for a different run", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    emit({ type: "process:started", runId: "other-run", processId: "p2" });

    expect(result.current.processes).toEqual([]);
  });

  it("clears prior output when a new process starts", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "old output" });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.output).toBe("old output"));

    emit({ type: "process:started", runId: "r1", processId: "p2" });

    expect(result.current.output).toBe("");
  });

  it("removes a process on a process:completed SSE event", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "" });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.processes).toEqual([process1]));

    emit({ type: "process:completed", runId: "r1", processId: "p1" });

    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("appends output chunks from process:output SSE events", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "start " });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.output).toBe("start "));

    emit({ type: "process:output", runId: "r1", processId: "p1", chunk: "more" });

    expect(result.current.output).toBe("start more");
  });

  it("ignores process:output events with no chunk", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "start " });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.output).toBe("start "));

    emit({ type: "process:output", runId: "r1", processId: "p1" });

    expect(result.current.output).toBe("start ");
  });

  it("truncates accumulated output to the last 8192 characters", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [process1] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "a".repeat(8000) });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.output).toHaveLength(8000));

    emit({ type: "process:output", runId: "r1", processId: "p1", chunk: "b".repeat(500) });

    expect(result.current.output).toHaveLength(8192);
    expect(result.current.output.endsWith("b".repeat(500))).toBe(true);
  });
});
