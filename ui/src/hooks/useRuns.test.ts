import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import type { Run } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getRuns: vi.fn() },
}));

vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

import { useRuns } from "./useRuns.ts";
import { api } from "@/api/client.ts";
import { useSSE } from "./useSSE.ts";

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };
const mockUseSSE = useSSE as unknown as ReturnType<typeof vi.fn>;

function makeRun(id: string, state: string): Run {
  return {
    id,
    linearIssueId: "iss-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "repo",
    branchName: null,
    prNumber: null,
    state,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 0,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
  };
}

describe("useRuns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches runs on mount and exposes them once loaded", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1", "Todo")] });
    const { result } = renderHook(() => useRuns());

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.runs).toEqual([makeRun("r1", "Todo")]);
    expect(result.current.error).toBeNull();
    expect(mockApi.getRuns).toHaveBeenCalledWith(undefined);
  });

  it("passes the state filter through to the API", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderHook(() => useRuns("Done"));
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Done"));
  });

  it("sets an error message and stops loading when the fetch fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("network down"));
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("network down");
    expect(result.current.runs).toEqual([]);
  });

  it("falls back to a generic error message for a non-Error rejection", async () => {
    mockApi.getRuns.mockRejectedValue("boom");
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("refetch() re-requests the runs list", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    mockApi.getRuns.mockClear();
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r2", "Done")] });
    await act(async () => {
      await result.current.refetch();
    });

    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
    expect(result.current.runs).toEqual([makeRun("r2", "Done")]);
  });

  it("re-fetches the full list on a run:created SSE event", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: { type: string; runId: string }) => void;
    mockApi.getRuns.mockClear();
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r3", "Todo")] });

    await act(async () => {
      sseHandler({ type: "run:created", runId: "r3" });
    });

    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.runs).toEqual([makeRun("r3", "Todo")]));
  });

  it("patches just the affected run's state in place on a run:state-changed SSE event, without refetching", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1", "Todo"), makeRun("r2", "Todo")] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: {
      type: string;
      runId: string;
      to: string;
    }) => void;
    mockApi.getRuns.mockClear();

    act(() => {
      sseHandler({ type: "run:state-changed", runId: "r1", to: "Done" });
    });

    expect(mockApi.getRuns).not.toHaveBeenCalled();
    expect(result.current.runs.find((r) => r.id === "r1")!.state).toBe("Done");
    expect(result.current.runs.find((r) => r.id === "r2")!.state).toBe("Todo");
  });

  it("ignores SSE event types it does not recognize", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun("r1", "Todo")] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const sseHandler = mockUseSSE.mock.calls[0]![0] as (e: { type: string; runId: string }) => void;
    mockApi.getRuns.mockClear();

    act(() => {
      sseHandler({ type: "process:started", runId: "r1" });
    });

    expect(mockApi.getRuns).not.toHaveBeenCalled();
    expect(result.current.runs).toEqual([makeRun("r1", "Todo")]);
  });
});
