import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRuns } from "./useRuns.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    MockEventSource.instances.push(this);
  }
  close() {}
}

const run1 = { id: "r1", state: "Planning" };
const run2 = { id: "r2", state: "Done" };

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    vi.stubGlobal("EventSource", MockEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts in a loading state with an empty list", () => {
    mockApi.getRuns.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRuns());
    expect(result.current.loading).toBe(true);
    expect(result.current.runs).toEqual([]);
  });

  it("loads runs successfully with no state filter", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [run1, run2] });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.runs).toEqual([run1, run2]);
    expect(result.current.error).toBeNull();
    expect(mockApi.getRuns).toHaveBeenCalledWith(undefined);
  });

  it("passes the state filter through to the API", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [run1] });
    renderHook(() => useRuns("Planning"));
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Planning"));
  });

  it("sets an error message when the fetch fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("server down"));
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("server down");
    expect(result.current.runs).toEqual([]);
  });

  it("falls back to a generic error message for a non-Error rejection", async () => {
    mockApi.getRuns.mockRejectedValue("boom");
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("refetches the full list on a run:created SSE event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [run1] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);

    mockApi.getRuns.mockResolvedValue({ runs: [run1, run2] });
    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:created", runId: "r2" }),
      });
    });

    await waitFor(() => expect(result.current.runs).toEqual([run1, run2]));
    expect(mockApi.getRuns).toHaveBeenCalledTimes(2);
  });

  it("patches a single run's state in place on a run:state-changed SSE event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [run1, run2] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:state-changed", runId: "r1", to: "Implementing" }),
      });
    });

    expect(result.current.runs).toEqual([
      { id: "r1", state: "Implementing" },
      run2,
    ]);
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("leaves the list untouched for an unrelated SSE event type", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [run1] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "r1" }),
      });
    });

    expect(result.current.runs).toEqual([run1]);
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });
});
