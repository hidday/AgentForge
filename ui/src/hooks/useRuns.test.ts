import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getRuns: vi.fn() },
}));

let sseHandler: ((event: unknown) => void) | undefined;
vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn((cb: (event: unknown) => void) => {
    sseHandler = cb;
  }),
}));

import { api } from "@/api/client.ts";
import { useRuns } from "./useRuns.ts";

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseHandler = undefined;
  });

  it("fetches runs on mount with no state filter", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [{ id: "r1", state: "Todo" }] });

    const { result } = renderHook(() => useRuns());
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.runs).toEqual([{ id: "r1", state: "Todo" }]);
    expect(mockApi.getRuns).toHaveBeenCalledWith(undefined);
  });

  it("passes the state filter through to the API", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderHook(() => useRuns("Done"));
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Done"));
  });

  it("sets an error message when the fetch fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("network down");
  });

  it("falls back to a generic error message for a non-Error rejection", async () => {
    mockApi.getRuns.mockRejectedValue(42);

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("refetches the full list on a run:created SSE event", async () => {
    mockApi.getRuns
      .mockResolvedValueOnce({ runs: [{ id: "r1", state: "Todo" }] })
      .mockResolvedValueOnce({ runs: [{ id: "r1", state: "Todo" }, { id: "r2", state: "Todo" }] });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      sseHandler!({ type: "run:created", runId: "r2" });
    });

    await waitFor(() => expect(result.current.runs).toHaveLength(2));
    expect(mockApi.getRuns).toHaveBeenCalledTimes(2);
  });

  it("patches a single run's state in place on a run:state-changed event, without refetching", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        { id: "r1", state: "Todo" },
        { id: "r2", state: "Todo" },
      ],
    });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      sseHandler!({ type: "run:state-changed", runId: "r2", to: "Implementing" });
    });

    expect(result.current.runs).toEqual([
      { id: "r1", state: "Todo" },
      { id: "r2", state: "Implementing" },
    ]);
    // Only the initial mount fetch — no refetch triggered by a state-changed event.
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("ignores SSE event types it does not care about", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [{ id: "r1", state: "Todo" }] });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      sseHandler!({ type: "process:output", runId: "r1" });
    });

    expect(result.current.runs).toEqual([{ id: "r1", state: "Todo" }]);
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("leaves other runs untouched when patching state for one run", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [{ id: "r1", state: "Todo" }],
    });

    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      sseHandler!({ type: "run:state-changed", runId: "unknown-run", to: "Done" });
    });

    expect(result.current.runs).toEqual([{ id: "r1", state: "Todo" }]);
  });
});
