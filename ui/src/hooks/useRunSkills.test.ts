import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getRunSkills: vi.fn() },
}));

vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

import { useRunSkills } from "./useRunSkills.ts";
import { api } from "@/api/client.ts";
import { useSSE } from "./useSSE.ts";

const mockApi = api as unknown as { getRunSkills: ReturnType<typeof vi.fn> };
const mockUseSSE = useSSE as unknown as ReturnType<typeof vi.fn>;

const SKILLS = { injectedSkills: [], distillationDecision: null, distilledSkill: null };

describe("useRunSkills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches skills for the run on mount", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(SKILLS);
    expect(mockApi.getRunSkills).toHaveBeenCalledWith("run-1");
  });

  it("sets an error message on fetch failure", async () => {
    mockApi.getRunSkills.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useRunSkills("run-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("boom");
  });

  it("falls back to a generic error message for a non-Error rejection", async () => {
    mockApi.getRunSkills.mockRejectedValue("boom");
    const { result } = renderHook(() => useRunSkills("run-1"));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch run skills");
  });

  it.each(["run:state-changed", "run:artifact-created"] as const)(
    "refetches on a %s SSE event for this run",
    async (eventType) => {
      mockApi.getRunSkills.mockResolvedValue(SKILLS);
      const { result } = renderHook(() => useRunSkills("run-1"));
      await waitFor(() => expect(result.current.loading).toBe(false));

      const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: {
        type: string;
        runId: string;
      }) => void;
      mockApi.getRunSkills.mockClear();

      await act(async () => {
        sseHandler({ type: eventType, runId: "run-1" });
      });

      expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1);
    },
  );

  it("ignores SSE events for a different run id", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: {
      type: string;
      runId: string;
    }) => void;
    mockApi.getRunSkills.mockClear();

    act(() => {
      sseHandler({ type: "run:state-changed", runId: "other-run" });
    });

    expect(mockApi.getRunSkills).not.toHaveBeenCalled();
  });

  it("ignores SSE event types it does not act on, even for this run", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: {
      type: string;
      runId: string;
    }) => void;
    mockApi.getRunSkills.mockClear();

    act(() => {
      sseHandler({ type: "process:started", runId: "run-1" });
    });

    expect(mockApi.getRunSkills).not.toHaveBeenCalled();
  });
});
