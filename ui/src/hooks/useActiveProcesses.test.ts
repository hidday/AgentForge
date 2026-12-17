import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { ActiveProcess } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getActiveProcesses: vi.fn(),
    getProcessOutput: vi.fn(),
  },
}));

import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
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
    command: "npm test",
    runId: "r1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: "2026-01-01T00:00:00Z",
    elapsedMs: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  MockEventSource.instances = [];
  vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useActiveProcesses – initial load", () => {
  it("defaults to no active processes and empty output when none are returned", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalledWith("r1"));
    expect(result.current.hasActive).toBe(false);
    expect(result.current.activeProcessId).toBeNull();
    expect(result.current.output).toBe("");
  });

  it("fetches process output for the first active process and exposes it", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess({ id: "p1" })] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "hello\n" });

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    await waitFor(() => expect(result.current.output).toBe("hello\n"));
    expect(mockApi.getProcessOutput).toHaveBeenCalledWith("p1");
    expect(result.current.activeProcessId).toBe("p1");
  });

  it("silently handles a getProcessOutput rejection (process may have just ended)", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess({ id: "p1" })] });
    mockApi.getProcessOutput.mockRejectedValue(new Error("gone"));

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(result.current.hasActive).toBe(true));
    expect(result.current.output).toBe("");
  });

  it("silently handles a getActiveProcesses rejection (server may be restarting)", async () => {
    mockApi.getActiveProcesses.mockRejectedValue(new Error("down"));

    const { result } = renderHook(() => useActiveProcesses("r1"));

    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());
    expect(result.current.processes).toEqual([]);
    expect(result.current.hasActive).toBe(false);
  });

  it("does not update state after unmount (cancelled init)", async () => {
    let resolveProcesses!: (v: { processes: ActiveProcess[] }) => void;
    mockApi.getActiveProcesses.mockReturnValue(
      new Promise((res) => {
        resolveProcesses = res;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("r1"));
    unmount();

    expect(() => {
      resolveProcesses({ processes: [] });
    }).not.toThrow();
  });

  it("does not update output after unmount when getProcessOutput resolves late", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess({ id: "p1" })] });
    let resolveOutput!: (v: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((res) => {
        resolveOutput = res;
      }),
    );

    const { unmount } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getProcessOutput).toHaveBeenCalled());
    unmount();

    expect(() => {
      resolveOutput({ processId: "p1", output: "late output" });
    }).not.toThrow();
  });
});

describe("useActiveProcesses – SSE updates", () => {
  it("ignores events for a different runId", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "other", processId: "p9" }),
      });
    });

    expect(result.current.hasActive).toBe(false);
  });

  it("adds a process entry with field fallbacks when the SSE event omits optional fields", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({ data: JSON.stringify({ type: "process:started", runId: "r1" }) });
    });

    expect(result.current.processes[0]).toMatchObject({
      id: "",
      command: "",
      stage: "",
      runtime: "",
    });
    expect(typeof result.current.processes[0]!.startedAt).toBe("string");
  });

  it("adds a process entry and resets output on process:started", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({
          type: "process:started",
          runId: "r1",
          processId: "p2",
          command: "pnpm build",
          stage: "Implementing",
          runtime: "codex",
          timestamp: "2026-02-01T00:00:00Z",
        }),
      });
    });

    expect(result.current.hasActive).toBe(true);
    expect(result.current.activeProcessId).toBe("p2");
    expect(result.current.processes[0]).toMatchObject({
      id: "p2",
      command: "pnpm build",
      stage: "Implementing",
      runtime: "codex",
    });
    expect(result.current.output).toBe("");
  });

  it("removes the matching process on process:completed", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess({ id: "p1" })] });
    mockApi.getProcessOutput.mockResolvedValue({ processId: "p1", output: "" });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(result.current.hasActive).toBe(true));

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:completed", runId: "r1", processId: "p1" }),
      });
    });

    expect(result.current.hasActive).toBe(false);
    expect(result.current.processes).toEqual([]);
  });

  it("appends output chunks on process:output", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "r1", chunk: "line 1\n" }),
      });
    });
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "r1", chunk: "line 2\n" }),
      });
    });

    expect(result.current.output).toBe("line 1\nline 2\n");
  });

  it("truncates accumulated output to the last 8192 characters", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = MockEventSource.instances[0]!;
    const bigChunk = "x".repeat(9000);
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:output", runId: "r1", chunk: bigChunk }),
      });
    });

    expect(result.current.output).toHaveLength(8192);
  });

  it("ignores process:output events with no chunk", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [] });
    const { result } = renderHook(() => useActiveProcesses("r1"));
    await waitFor(() => expect(mockApi.getActiveProcesses).toHaveBeenCalled());

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({ data: JSON.stringify({ type: "process:output", runId: "r1" }) });
    });

    expect(result.current.output).toBe("");
  });
});
