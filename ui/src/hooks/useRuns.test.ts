import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRuns } from "./useRuns.ts";
import { api } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
  },
}));

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor() {
    MockEventSource.instances.push(this);
  }
}

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    // @ts-expect-error -- installing a minimal EventSource mock for jsdom
    globalThis.EventSource = MockEventSource;
  });

  it("starts in a loading state with no runs", () => {
    mockApi.getRuns.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRuns());

    expect(result.current.loading).toBe(true);
    expect(result.current.runs).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  it("populates runs and clears loading on successful fetch", async () => {
    const runs = [{ id: "r1", state: "planning" }];
    mockApi.getRuns.mockResolvedValue({ runs });

    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.runs).toEqual(runs);
    expect(result.current.error).toBeNull();
  });

  it("passes the state filter through to api.getRuns", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });

    renderHook(() => useRuns("active"));

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("active"));
  });

  it("sets an error message when the fetch rejects with an Error", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));

    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("network down");
    expect(result.current.runs).toEqual([]);
  });

  it("falls back to a generic error message when the rejection is not an Error", async () => {
    mockApi.getRuns.mockRejectedValue("boom");

    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("refetches when stateFilter changes between renders", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });

    const { rerender } = renderHook(({ state }) => useRuns(state), {
      initialProps: { state: undefined as string | undefined },
    });

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    rerender({ state: "done" });

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(2));
    expect(mockApi.getRuns).toHaveBeenLastCalledWith("done");
  });

  it("refetch() triggers another call to api.getRuns", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.refetch();
    });

    expect(mockApi.getRuns).toHaveBeenCalledTimes(2);
  });

  it("re-fetches runs on a run:created SSE event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderHook(() => useRuns());

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    const source = MockEventSource.instances[0];
    await act(async () => {
      source.onmessage!({ data: JSON.stringify({ type: "run:created", runId: "r9" }) });
    });

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(2));
  });

  it("updates a run's state in place on a run:state-changed SSE event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [{ id: "r1", state: "planning" }] });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    const source = MockEventSource.instances[0];
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:state-changed", runId: "r1", to: "executing" }),
      });
    });

    expect(result.current.runs[0]!.state).toBe("executing");
    // No extra fetch triggered by a state-changed event.
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("ignores SSE events of an unrelated type (no refetch, no state mutation)", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [{ id: "r1", state: "planning" }] });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    const source = MockEventSource.instances[0];
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "r1" }),
      });
    });

    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
    expect(result.current.runs[0]!.state).toBe("planning");
  });

  it("leaves other runs unchanged when a run:state-changed event targets a different run id", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        { id: "r1", state: "planning" },
        { id: "r2", state: "planning" },
      ],
    });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.runs).toHaveLength(2));

    const source = MockEventSource.instances[0];
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:state-changed", runId: "r1", to: "executing" }),
      });
    });

    expect(result.current.runs.find((r) => r.id === "r2")!.state).toBe("planning");
  });
});
