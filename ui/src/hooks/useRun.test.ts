import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getRun: vi.fn() },
}));

let sseCallback: ((event: unknown) => void) | undefined;
vi.mock("./useSSE.ts", () => ({
  useSSE: (cb: (event: unknown) => void) => {
    sseCallback = cb;
  },
}));

import { useRun } from "./useRun.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as { getRun: ReturnType<typeof vi.fn> };

const DETAIL = {
  run: { id: "run-1", state: "Planning" },
  artifacts: [],
  events: [],
};

describe("useRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = undefined;
  });

  it("starts in a loading state with no data", () => {
    mockApi.getRun.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRun("run-1"));
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("fetches the run on mount and exposes it once resolved", async () => {
    mockApi.getRun.mockResolvedValue(DETAIL);
    const { result } = renderHook(() => useRun("run-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRun).toHaveBeenCalledWith("run-1");
    expect(result.current.data).toEqual(DETAIL);
    expect(result.current.error).toBeNull();
  });

  it("surfaces the error message and leaves data null when the fetch rejects", async () => {
    mockApi.getRun.mockRejectedValue(new Error("not found"));
    const { result } = renderHook(() => useRun("run-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("not found");
    expect(result.current.data).toBeNull();
  });

  it("falls back to a generic error message for a non-Error rejection", async () => {
    mockApi.getRun.mockRejectedValue("boom");
    const { result } = renderHook(() => useRun("run-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch run");
  });

  it("refetches on a matching SSE event for this run, but ignores events for other runs", async () => {
    mockApi.getRun.mockResolvedValue(DETAIL);
    const { result } = renderHook(() => useRun("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRun.mockClear();

    await act(async () => {
      sseCallback!({ type: "run:state-changed", runId: "other-run" });
    });
    expect(mockApi.getRun).not.toHaveBeenCalled();

    await act(async () => {
      sseCallback!({ type: "run:state-changed", runId: "run-1" });
    });
    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledWith("run-1"));
  });

  it("exposes a refetch function that re-runs the fetch on demand", async () => {
    mockApi.getRun.mockResolvedValue(DETAIL);
    const { result } = renderHook(() => useRun("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRun.mockClear();

    await act(async () => {
      await result.current.refetch();
    });
    expect(mockApi.getRun).toHaveBeenCalledTimes(1);
  });
});
