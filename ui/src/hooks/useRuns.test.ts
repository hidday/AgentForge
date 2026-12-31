import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRuns } from "./useRuns.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getRuns: vi.fn() },
}));

import { api } from "@/api/client.ts";
const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeEventSource.instances.push(this);
  }
  close() {}
}

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches runs on mount and exposes them once loaded", async () => {
    const runs = [{ id: "r1" }];
    mockApi.getRuns.mockResolvedValue({ runs });

    const { result } = renderHook(() => useRuns());

    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.runs).toEqual(runs);
    expect(result.current.error).toBeNull();
    expect(mockApi.getRuns).toHaveBeenCalledWith(undefined);
  });

  it("passes the state filter through to the API", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });

    renderHook(() => useRuns("Planning"));

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Planning"));
  });

  it("sets an error message when the fetch fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));

    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe("network down");
    expect(result.current.runs).toEqual([]);
  });

  it("falls back to a generic error message for a non-Error rejection", async () => {
    mockApi.getRuns.mockRejectedValue("boom");

    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("refetches when a run:created SSE event arrives", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });

    renderHook(() => useRuns());
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({ type: "run:created", runId: "run-2" }),
      });
    });

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(2));
  });

  it("patches the matching run's state in place on run:state-changed, without refetching", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [{ id: "run-1", state: "Planning" }] });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.runs).toHaveLength(1));

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({
          type: "run:state-changed",
          runId: "run-1",
          to: "Implementing",
        }),
      });
    });

    expect(result.current.runs[0]).toEqual({ id: "run-1", state: "Implementing" });
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("leaves other runs untouched on run:state-changed for a different run id", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        { id: "run-1", state: "Planning" },
        { id: "run-2", state: "Planning" },
      ],
    });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.runs).toHaveLength(2));

    act(() => {
      FakeEventSource.instances[0]!.onmessage!({
        data: JSON.stringify({
          type: "run:state-changed",
          runId: "run-1",
          to: "Implementing",
        }),
      });
    });

    expect(result.current.runs.find((r) => r.id === "run-2")!.state).toBe("Planning");
  });

  it("exposes a refetch function that re-invokes the API", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.refetch();
    });

    expect(mockApi.getRuns).toHaveBeenCalledTimes(2);
  });
});
