import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getRuns: vi.fn() },
}));

let sseCallback: ((event: unknown) => void) | undefined;
vi.mock("./useSSE.ts", () => ({
  useSSE: (cb: (event: unknown) => void) => {
    sseCallback = cb;
  },
}));

import { useRuns } from "./useRuns.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

const RUNS = [
  { id: "run-1", state: "Planning" },
  { id: "run-2", state: "Done" },
];

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = undefined;
  });

  it("fetches runs on mount with no filter applied", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: RUNS });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRuns).toHaveBeenCalledWith(undefined);
    expect(result.current.runs).toEqual(RUNS);
  });

  it("passes the state filter through to the API call", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: RUNS });
    renderHook(() => useRuns("Planning"));
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Planning"));
  });

  it("surfaces an error message on rejection", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("network down");
    expect(result.current.runs).toEqual([]);
  });

  it("re-fetches the full list when a run:created SSE event arrives", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: RUNS });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRuns.mockClear();

    await act(async () => {
      sseCallback!({ type: "run:created", runId: "run-3" });
    });
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));
  });

  it("patches just the affected run's state in place on a run:state-changed event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: RUNS });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRuns.mockClear();

    await act(async () => {
      sseCallback!({ type: "run:state-changed", runId: "run-1", to: "Implementing" });
    });

    expect(mockApi.getRuns).not.toHaveBeenCalled();
    expect(result.current.runs.find((r) => r.id === "run-1")?.state).toBe("Implementing");
    expect(result.current.runs.find((r) => r.id === "run-2")?.state).toBe("Done");
  });
});
