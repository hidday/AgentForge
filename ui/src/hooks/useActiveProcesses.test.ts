import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useActiveProcesses } from "./useActiveProcesses.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() },
}));

import { api } from "@/api/client.ts";
const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeEventSource.instances.push(this);
  }
  close() {}
}

const activeProcess = {
  id: "proc-1",
  pid: 123,
  command: "run tests",
  runId: "run-1",
  stage: "Implementing",
  runtime: "claude-code",
  startedAt: "2026-01-01T00:00:00Z",
  elapsedMs: 0,
};

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts with no active processes when none are running", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("run-1"));

    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(result.current.processes).toEqual([]);
  });

  it("loads the active process and its existing output on mount", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "proc-1", output: "hello\n" });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));

    expect(result.current.activeProcessId).toBe("proc-1");
    expect(result.current.output).toBe("hello\n");
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("proc-1");
  });

  it("tolerates the process output fetch failing (process may have just ended)", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("");
  });

  it("tolerates the initial processes fetch failing (server may be restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("server down"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.hasActive).toBe(false);
  });

  it("adds a process and resets output on a process:started event", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({
          type: "process:started",
          runId: "run-1",
          processId: "proc-2",
          command: "build",
          stage: "Implementing",
          runtime: "codex",
        }),
      });
    });

    expect(result.current.hasActive).toBe(true);
    expect(result.current.processes[0]).toMatchObject({
      id: "proc-2",
      command: "build",
      stage: "Implementing",
      runtime: "codex",
    });
    expect(result.current.output).toBe("");
  });

  it("appends output chunks from process:output events", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "run-1", chunk: "foo" }),
      });
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "run-1", chunk: "bar" }),
      });
    });

    expect(result.current.output).toBe("foobar");
  });

  it("truncates output to the last 8192 characters", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const bigChunk = "a".repeat(5000);
    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "run-1", chunk: bigChunk }),
      });
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "run-1", chunk: bigChunk }),
      });
    });

    expect(result.current.output.length).toBe(8192);
    expect(result.current.output.endsWith("a")).toBe(true);
  });

  it("removes a process on process:completed", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [activeProcess] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "proc-1", output: "" });

    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({
          type: "process:completed",
          runId: "run-1",
          processId: "proc-1",
        }),
      });
    });

    expect(result.current.hasActive).toBe(false);
    expect(result.current.processes).toEqual([]);
  });

  it("ignores SSE events for a different run id", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "run-2", processId: "x" }),
      });
    });

    expect(result.current.hasActive).toBe(false);
  });
});
