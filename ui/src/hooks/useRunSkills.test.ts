import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useRunSkills } from "./useRunSkills.ts";
import { api } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRunSkills: vi.fn(),
  },
}));

const mockApi = api as unknown as { getRunSkills: ReturnType<typeof vi.fn> };

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor() {
    MockEventSource.instances.push(this);
  }
}

describe("useRunSkills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    // @ts-expect-error -- installing a minimal EventSource mock for jsdom
    globalThis.EventSource = MockEventSource;
  });

  it("starts in a loading state with null data", () => {
    mockApi.getRunSkills.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRunSkills("r1"));

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeNull();
    expect(result.current.error).toBeNull();
  });

  it("populates data and clears loading on successful fetch", async () => {
    const payload = { injectedSkills: [], distillationDecision: null, distilledSkill: null };
    mockApi.getRunSkills.mockResolvedValue(payload);

    const { result } = renderHook(() => useRunSkills("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(payload);
    expect(mockApi.getRunSkills).toHaveBeenCalledWith("r1");
  });

  it("sets an error message when the fetch rejects with an Error", async () => {
    mockApi.getRunSkills.mockRejectedValue(new Error("skills unavailable"));

    const { result } = renderHook(() => useRunSkills("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("skills unavailable");
  });

  it("falls back to a generic error message when the rejection is not an Error", async () => {
    mockApi.getRunSkills.mockRejectedValue("boom");

    const { result } = renderHook(() => useRunSkills("r1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch run skills");
  });

  it("refetches with the new id when runId changes between renders", async () => {
    mockApi.getRunSkills.mockResolvedValue({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    });

    const { rerender } = renderHook(({ id }) => useRunSkills(id), {
      initialProps: { id: "r1" },
    });

    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledWith("r1"));

    rerender({ id: "r2" });

    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledWith("r2"));
    expect(mockApi.getRunSkills).toHaveBeenCalledTimes(2);
  });

  it("refetch() triggers another call to api.getRunSkills", async () => {
    mockApi.getRunSkills.mockResolvedValue({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    });
    const { result } = renderHook(() => useRunSkills("r1"));

    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.refetch();
    });

    expect(mockApi.getRunSkills).toHaveBeenCalledTimes(2);
  });

  it.each(["run:state-changed", "run:artifact-created"])(
    "refetches on a matching-run %s SSE event",
    async (eventType) => {
      mockApi.getRunSkills.mockResolvedValue({
        injectedSkills: [],
        distillationDecision: null,
        distilledSkill: null,
      });
      renderHook(() => useRunSkills("r1"));

      await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1));

      const source = MockEventSource.instances[0];
      await act(async () => {
        source.onmessage!({ data: JSON.stringify({ type: eventType, runId: "r1" }) });
      });

      await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(2));
    },
  );

  it("ignores an SSE event for a different run id", async () => {
    mockApi.getRunSkills.mockResolvedValue({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    });
    renderHook(() => useRunSkills("r1"));

    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1));

    const source = MockEventSource.instances[0];
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:state-changed", runId: "other-run" }),
      });
    });

    await new Promise((r) => setTimeout(r, 0));
    expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1);
  });

  it("ignores a matching-run SSE event of an unrelated type", async () => {
    mockApi.getRunSkills.mockResolvedValue({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    });
    renderHook(() => useRunSkills("r1"));

    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1));

    const source = MockEventSource.instances[0];
    act(() => {
      source.onmessage!({ data: JSON.stringify({ type: "run:created", runId: "r1" }) });
    });

    await new Promise((r) => setTimeout(r, 0));
    expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1);
  });
});
