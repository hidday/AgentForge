import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { Run } from "@/api/client.ts";
import type { DashboardEvent } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
  },
}));

let capturedHandler: ((event: DashboardEvent) => void) | null = null;
vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn((handler: (event: DashboardEvent) => void) => {
    capturedHandler = handler;
  }),
}));

import { useRuns } from "./useRuns.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

function makeRun(id: string, state = "Todo"): Run {
  return { id, state } as unknown as Run;
}

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedHandler = null;
  });

  it("starts in a loading state with an empty list", () => {
    mockApi.getRuns.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRuns());
    expect(result.current.loading).toBe(true);
    expect(result.current.runs).toEqual([]);
  });

  it("fetches without a state filter by default", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1")] });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRuns).toHaveBeenCalledWith(undefined);
    expect(result.current.runs).toEqual([makeRun("r1")]);
  });

  it("passes the stateFilter through to the API call", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderHook(() => useRuns("Implementing"));

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Implementing"));
  });

  it("sets an error message and keeps runs empty on fetch failure", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("network down");
    expect(result.current.runs).toEqual([]);
  });

  it("falls back to a generic error message for non-Error rejections", async () => {
    mockApi.getRuns.mockRejectedValue({ some: "object" });
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("re-fetches the full list on a run:created SSE event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1")] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);

    capturedHandler?.({ type: "run:created", runId: "r2" });

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(2));
  });

  it("patches a run's state in place on a run:state-changed event without refetching", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1", "Todo")] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);

    capturedHandler?.({ type: "run:state-changed", runId: "r1", to: "Done" });

    await waitFor(() =>
      expect(result.current.runs.find((r) => r.id === "r1")?.state).toBe("Done"),
    );
    // No extra fetch — the update was applied locally.
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("leaves other runs untouched when patching one run's state", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [makeRun("r1", "Todo"), makeRun("r2", "Todo")],
    });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    capturedHandler?.({ type: "run:state-changed", runId: "r1", to: "Done" });

    await waitFor(() =>
      expect(result.current.runs.find((r) => r.id === "r1")?.state).toBe("Done"),
    );
    expect(result.current.runs.find((r) => r.id === "r2")?.state).toBe("Todo");
  });

  it("ignores SSE event types it doesn't handle, leaving the run list unchanged", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1")] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    capturedHandler?.({ type: "process:output", runId: "r1" });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
    expect(result.current.runs).toEqual([makeRun("r1")]);
  });

  it("exposes a refetch function", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);

    await result.current.refetch();
    expect(mockApi.getRuns).toHaveBeenCalledTimes(2);
  });
});
