import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRun } from "./useRun.ts";
import { api } from "@/api/client.ts";
import { useSSE, type DashboardEvent } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getRun: vi.fn() },
}));
vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

const mockApi = api as unknown as { getRun: ReturnType<typeof vi.fn> };
const mockUseSSE = useSSE as unknown as ReturnType<typeof vi.fn>;

describe("useRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches run detail for the given id and clears loading", async () => {
    const detail = { run: { id: "run-1" }, artifacts: [], events: [] };
    mockApi.getRun.mockResolvedValue(detail);

    const { result } = renderHook(() => useRun("run-1"));
    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(detail);
    expect(result.current.error).toBeNull();
    expect(mockApi.getRun).toHaveBeenCalledWith("run-1");
  });

  it("surfaces the error message on failure", async () => {
    mockApi.getRun.mockRejectedValue(new Error("not found"));
    const { result } = renderHook(() => useRun("missing"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("not found");
    expect(result.current.data).toBeNull();
  });

  it("falls back to a generic error message for non-Error rejections", async () => {
    mockApi.getRun.mockRejectedValue("boom");
    const { result } = renderHook(() => useRun("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch run");
  });

  it("refetches on a matching SSE event and ignores unrelated run ids", async () => {
    mockApi.getRun.mockResolvedValue({ run: { id: "run-1" }, artifacts: [], events: [] });
    renderHook(() => useRun("run-1"));
    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(1));

    const handleSSE = mockUseSSE.mock.calls[0]![0] as (e: DashboardEvent) => void;

    act(() => {
      handleSSE({ type: "run:state-changed", runId: "run-2" });
    });
    expect(mockApi.getRun).toHaveBeenCalledTimes(1);

    await act(async () => {
      handleSSE({ type: "run:state-changed", runId: "run-1" });
    });
    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(2));
  });

  it("re-fetches when the runId changes and exposes a manual refetch", async () => {
    mockApi.getRun.mockResolvedValue({ run: { id: "run-1" }, artifacts: [], events: [] });
    const { result, rerender } = renderHook(({ id }) => useRun(id), {
      initialProps: { id: "run-1" },
    });
    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(1));

    rerender({ id: "run-2" });
    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledWith("run-2"));

    await act(async () => {
      await result.current.refetch();
    });
    expect(mockApi.getRun).toHaveBeenCalledTimes(3);
  });
});
