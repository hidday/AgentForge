import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRun } from "./useRun.ts";
import { api } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRun: vi.fn(),
  },
}));

const mockApi = api as unknown as { getRun: ReturnType<typeof vi.fn> };

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor() {
    MockEventSource.instances.push(this);
  }
}

describe("useRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    // @ts-expect-error -- installing a minimal EventSource mock for jsdom
    globalThis.EventSource = MockEventSource;
  });

  it("starts in a loading state with null data", () => {
    mockApi.getRun.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRun("r1"));

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("populates data and clears loading on successful fetch", async () => {
    const payload = { run: { id: "r1" }, artifacts: [], events: [] };
    mockApi.getRun.mockResolvedValue(payload);

    const { result } = renderHook(() => useRun("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(payload);
    expect(result.current.error).toBeNull();
    expect(mockApi.getRun).toHaveBeenCalledWith("r1");
  });

  it("sets an error message when the fetch rejects with an Error", async () => {
    mockApi.getRun.mockRejectedValue(new Error("not found"));

    const { result } = renderHook(() => useRun("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("not found");
    expect(result.current.data).toBeNull();
  });

  it("falls back to a generic error message when the rejection is not an Error", async () => {
    mockApi.getRun.mockRejectedValue("boom");

    const { result } = renderHook(() => useRun("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch run");
  });

  it("refetches with the new id when runId changes between renders", async () => {
    mockApi.getRun.mockResolvedValue({ run: { id: "r1" }, artifacts: [], events: [] });

    const { rerender } = renderHook(({ id }) => useRun(id), {
      initialProps: { id: "r1" },
    });

    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledWith("r1"));

    rerender({ id: "r2" });

    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledWith("r2"));
    expect(mockApi.getRun).toHaveBeenCalledTimes(2);
  });

  it("refetch() triggers another call to api.getRun", async () => {
    mockApi.getRun.mockResolvedValue({ run: { id: "r1" }, artifacts: [], events: [] });
    const { result } = renderHook(() => useRun("r1"));

    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.refetch();
    });

    expect(mockApi.getRun).toHaveBeenCalledTimes(2);
  });

  it("refetches on an SSE event matching this run's id", async () => {
    mockApi.getRun.mockResolvedValue({ run: { id: "r1" }, artifacts: [], events: [] });
    renderHook(() => useRun("r1"));

    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(1));

    const source = MockEventSource.instances[0];
    await act(async () => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:artifact-created", runId: "r1" }),
      });
    });

    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(2));
  });

  it("ignores an SSE event for a different run id", async () => {
    mockApi.getRun.mockResolvedValue({ run: { id: "r1" }, artifacts: [], events: [] });
    renderHook(() => useRun("r1"));

    await waitFor(() => expect(mockApi.getRun).toHaveBeenCalledTimes(1));

    const source = MockEventSource.instances[0];
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:artifact-created", runId: "other-run" }),
      });
    });

    // Give any pending microtasks a chance to run, then confirm no extra fetch happened.
    await new Promise((r) => setTimeout(r, 0));
    expect(mockApi.getRun).toHaveBeenCalledTimes(1);
  });
});
