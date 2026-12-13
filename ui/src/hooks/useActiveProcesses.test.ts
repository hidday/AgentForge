import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api, type ActiveProcess } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
  },
}));

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor() {
    MockEventSource.instances.push(this);
  }
}

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "p1",
    pid: 123,
    command: "run-thing",
    runId: "r1",
    stage: "executing",
    runtime: "claude",
    startedAt: "2024-01-01T00:00:00Z",
    elapsedMs: 10,
    ...overrides,
  };
}

describe("useActiveProcesses", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    // @ts-expect-error -- installing a minimal EventSource mock for jsdom
    globalThis.EventSource = MockEventSource;
  });

  it("starts with empty processes, no active process, and empty output", () => {
    mockApi.getActiveProcesses.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useActiveProcesses("r1"));

    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(result.current.output).toBe("");
  });

  it("loads processes and leaves output empty when there are no active processes", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("r1"));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
    expect(mockApi.getProcessOutput).not.toHaveBeenCalled();
  });

  it("loads processes and fetches output for the first process when processes exist", async () => {
    const proc = makeProcess();
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "hello output" });

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(result.current.output).toBe("hello output"));
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1");
    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe("p1");
    expect(result.current.processes).toEqual([proc]);
  });

  it("swallows getProcessOutput failures, leaving output empty", async () => {
    const proc = makeProcess();
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("process ended"));

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(result.current.processes).toEqual([proc]));
    expect(result.current.output).toBe("");
  });

  it("swallows getActiveProcesses failures, leaving processes empty", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("server restarting"));

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    // give the rejected promise's catch handler a tick
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("re-fetches when runId changes between renders", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });

    const { rerender } = renderHook(({ id }) => useActiveProcesses(id), {
      initialProps: { id: "r1" },
    });

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("r1"));

    rerender({ id: "r2" });

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("r2"));
    expect(mockApi.getActiveProcesses).toHaveBeenCalledTimes(2);
  });

  it("does not update state after unmount (init effect is cancelled)", async () => {
    let resolveProcesses!: (v: { processes: ActiveProcess[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((res) => {
        resolveProcesses = res;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("r1"));
    unmount();

    // Resolving after unmount must not throw or cause a React state-update warning.
    expect(() => resolveProcesses({ processes: [] })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });

  it("does not update output after unmount while getProcessOutput is still pending", async () => {
    const proc = makeProcess();
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [proc] });
    let resolveOutput!: (v: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((res) => {
        resolveOutput = res;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1"));

    unmount();

    expect(() => resolveOutput({ processId: "p1", output: "late output" })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
  });

  describe("SSE handling", () => {
    async function setup() {
      mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
      const { result } = renderHook(() => useActiveProcesses("r1"));
      await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledTimes(1));
      const source = MockEventSource.instances[0];
      return { result, source };
    }

    it("ignores SSE events for a different run id", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:started", runId: "other-run" }),
        });
      });

      expect(result.current.processes).toEqual([]);
    });

    it("adds a process entry on process:started with defaults for missing optional fields", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({
            type: "process:started",
            runId: "r1",
            processId: "p9",
            command: "do-thing",
            stage: "reviewing",
            runtime: "codex",
            timestamp: "2024-02-02T00:00:00Z",
          }),
        });
      });

      expect(result.current.processes).toHaveLength(1);
      expect(result.current.processes[0]).toEqual({
        id: "p9",
        pid: 0,
        command: "do-thing",
        runId: "r1",
        stage: "reviewing",
        runtime: "codex",
        startedAt: "2024-02-02T00:00:00Z",
        elapsedMs: 0,
      });
      expect(result.current.output).toBe("");
    });

    it("fills in empty-string/timestamp defaults when optional fields are absent", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:started", runId: "r1" }),
        });
      });

      const entry = result.current.processes[0]!;
      expect(entry.id).toBe("");
      expect(entry.command).toBe("");
      expect(entry.stage).toBe("");
      expect(entry.runtime).toBe("");
      expect(typeof entry.startedAt).toBe("string");
      expect(entry.startedAt.length).toBeGreaterThan(0);
    });

    it("resets output when a new process starts", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({
            type: "process:started",
            runId: "r1",
            processId: "p1",
          }),
        });
      });
      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:output", runId: "r1", chunk: "abc" }),
        });
      });
      expect(result.current.output).toBe("abc");

      act(() => {
        source.onmessage!({
          data: JSON.stringify({
            type: "process:started",
            runId: "r1",
            processId: "p2",
          }),
        });
      });

      expect(result.current.output).toBe("");
    });

    it("removes a process on process:completed matching its id", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:started", runId: "r1", processId: "p1" }),
        });
      });
      expect(result.current.processes).toHaveLength(1);

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:completed", runId: "r1", processId: "p1" }),
        });
      });

      expect(result.current.processes).toHaveLength(0);
      expect(result.current.hasActive).toBe(false);
      expect(result.current.activeProcessId).toBeNull();
    });

    it("leaves other processes when process:completed targets a different id", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:started", runId: "r1", processId: "p1" }),
        });
      });
      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:started", runId: "r1", processId: "p2" }),
        });
      });
      expect(result.current.processes).toHaveLength(2);

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:completed", runId: "r1", processId: "p1" }),
        });
      });

      expect(result.current.processes.map((p) => p.id)).toEqual(["p2"]);
    });

    it("appends output chunks on process:output", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:output", runId: "r1", chunk: "hello " }),
        });
      });
      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:output", runId: "r1", chunk: "world" }),
        });
      });

      expect(result.current.output).toBe("hello world");
    });

    it("ignores process:output events with no chunk", async () => {
      const { result, source } = await setup();

      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:output", runId: "r1" }),
        });
      });

      expect(result.current.output).toBe("");
    });

    it("truncates accumulated output to the last 8192 characters", async () => {
      const { result, source } = await setup();

      const big = "a".repeat(8000);
      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:output", runId: "r1", chunk: big }),
        });
      });
      act(() => {
        source.onmessage!({
          data: JSON.stringify({ type: "process:output", runId: "r1", chunk: "b".repeat(300) }),
        });
      });

      expect(result.current.output.length).toBe(8192);
      expect(result.current.output.endsWith("b".repeat(300))).toBe(true);
    });
  });
});
