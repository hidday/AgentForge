import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getRun: vi.fn() },
}));

vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

import { useRun } from "./useRun.ts";
import { api } from "@/api/client.ts";
import { useSSE } from "./useSSE.ts";

const mockApi = api as unknown as { getRun: ReturnType<typeof vi.fn> };
const mockUseSSE = useSSE as unknown as ReturnType<typeof vi.fn>;

const DETAIL = { run: { id: "run-1" }, artifacts: [], events: [] };

describe("useRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches the run detail for the given id on mount", async () => {
    mockApi.getRun.mockResolvedValue(DETAIL);
    const { result } = renderHook(() => useRun("run-1"));

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.data).toEqual(DETAIL);
    expect(result.current.error).toBeNull();
    expect(mockApi.getRun).toHaveBeenCalledWith("run-1");
  });

  it("sets an error message on fetch failure", async () => {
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

  it("refetches when an SSE event matches this run's id", async () => {
    mockApi.getRun.mockResolvedValue(DETAIL);
    const { result } = renderHook(() => useRun("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: { runId: string }) => void;
    mockApi.getRun.mockClear();
    const updated = { run: { id: "run-1", state: "Done" }, artifacts: [], events: [] };
    mockApi.getRun.mockResolvedValue(updated);

    await act(async () => {
      sseHandler({ runId: "run-1" });
    });

    expect(mockApi.getRun).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.data).toEqual(updated));
  });

  it("ignores SSE events for a different run id", async () => {
    mockApi.getRun.mockResolvedValue(DETAIL);
    const { result } = renderHook(() => useRun("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: { runId: string }) => void;
    mockApi.getRun.mockClear();

    act(() => {
      sseHandler({ runId: "other-run" });
    });

    expect(mockApi.getRun).not.toHaveBeenCalled();
  });

  it("refetch() re-requests the run detail", async () => {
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
