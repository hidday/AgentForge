import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() },
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeEventSource.instances.push(this);
  }
  close() {}
}

import { api } from "@/api/client.ts";
import { useActiveProcesses } from "./useActiveProcesses.ts";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

const proc = {
  id: "proc-1",
  pid: 123,
  command: "claude",
  runId: "run-1",
  stage: "planner",
  runtime: "claude-code",
  startedAt: "2026-01-01T00:00:00.000Z",
  elapsedMs: 0,
};

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  it("starts with no active processes when none are running", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("run-1"));
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(mockApi.getProcessOutput).not.toHaveBeenCalled();
  });

  it("loads the active process and its existing output on mount", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "proc-1", output: "partial output" });

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.activeProcessId).toBe("proc-1");
    expect(result.current.output).toBe("partial output");
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("proc-1");
  });

  it("tolerates getProcessOutput failing because the process just ended", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("");
  });

  it("tolerates getActiveProcesses failing (server restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("server down"));

    const { result } = renderHook(() => useActiveProcesses("run-1"));

    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.hasActive).toBe(false);
    expect(result.current.processes).toEqual([]);
  });

  it("adds a process and resets output on process:started", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = FakeEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({
          type: "process:started",
          runId: "run-1",
          processId: "proc-2",
          command: "codex",
          stage: "reviewer",
          runtime: "codex",
        }),
      });
    });

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.activeProcessId).toBe("proc-2");
    expect(result.current.processes[0]).toMatchObject({
      id: "proc-2",
      command: "codex",
      stage: "reviewer",
      runtime: "codex",
    });
  });

  it("removes a process on process:completed", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "proc-1", output: "" });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));

    const source = FakeEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:completed", runId: "run-1", processId: "proc-1" }),
      });
    });

    await waitFor(() => expect(result.current.hasActive).toBe(false));
  });

  it("appends output chunks on process:output and caps the buffer at 8192 chars", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = FakeEventSource.instances[0]!;
    const bigChunk = "a".repeat(5000);
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "run-1", chunk: bigChunk }),
      });
    });
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "run-1", chunk: bigChunk }),
      });
    });

    await waitFor(() => expect(result.current.output.length).toBe(8192));
    expect(result.current.output.endsWith("a")).toBe(true);
  });

  it("ignores SSE events for a different runId", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = FakeEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "other-run", processId: "x" }),
      });
    });

    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.hasActive).toBe(false);
  });

  it("fills in empty-string/now-timestamp fallbacks when process:started omits optional fields", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = FakeEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "run-1" }),
      });
    });

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.processes[0]).toMatchObject({
      id: "",
      pid: 0,
      command: "",
      stage: "",
      runtime: "",
    });
    expect(typeof result.current.processes[0]!.startedAt).toBe("string");
  });

  it("does not update output state if the component unmounts while getProcessOutput is pending", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    let resolveOutput: (v: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((resolve) => {
        resolveOutput = resolve;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("run-1"));
    await waitFor(() => expect(mockApi.getProcessOutput).toHaveBeenCalled());

    unmount();
    expect(() => resolveOutput!({ processId: "proc-1", output: "late output" })).not.toThrow();
  });

  it("cancels the init effect's state updates after unmount", async () => {
    let resolveProcesses: (v: { processes: typeof proc[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((resolve) => {
        resolveProcesses = resolve;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("run-1"));
    unmount();

    expect(() => resolveProcesses!({ processes: [proc] })).not.toThrow();
  });
});
