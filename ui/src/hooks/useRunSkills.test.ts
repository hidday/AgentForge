import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: { getRunSkills: vi.fn() },
}));

let sseCallback: ((event: unknown) => void) | undefined;
vi.mock("./useSSE.ts", () => ({
  useSSE: (cb: (event: unknown) => void) => {
    sseCallback = cb;
  },
}));

import { useRunSkills } from "./useRunSkills.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as { getRunSkills: ReturnType<typeof vi.fn> };

const SKILLS = {
  injectedSkills: [],
  distillationDecision: null,
  distilledSkill: null,
};

describe("useRunSkills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = undefined;
  });

  it("fetches skills for the given run on mount", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(mockApi.getRunSkills).toHaveBeenCalledWith("run-1");
    expect(result.current.data).toEqual(SKILLS);
  });

  it("surfaces an error message on rejection", async () => {
    mockApi.getRunSkills.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("boom");
  });

  it("ignores SSE events for a different run", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRunSkills.mockClear();

    await act(async () => {
      sseCallback!({ type: "run:state-changed", runId: "other-run" });
    });
    expect(mockApi.getRunSkills).not.toHaveBeenCalled();
  });

  it("refetches on run:state-changed and run:artifact-created for this run", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRunSkills.mockClear();

    await act(async () => {
      sseCallback!({ type: "run:state-changed", runId: "run-1" });
    });
    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(1));

    await act(async () => {
      sseCallback!({ type: "run:artifact-created", runId: "run-1" });
    });
    await waitFor(() => expect(mockApi.getRunSkills).toHaveBeenCalledTimes(2));
  });

  it("does not refetch for an unrelated event type on the same run", async () => {
    mockApi.getRunSkills.mockResolvedValue(SKILLS);
    const { result } = renderHook(() => useRunSkills("run-1"));
    await waitFor(() => expect(result.current.loading).toBe(false));
    mockApi.getRunSkills.mockClear();

    await act(async () => {
      sseCallback!({ type: "process:started", runId: "run-1" });
    });
    expect(mockApi.getRunSkills).not.toHaveBeenCalled();
  });
});
