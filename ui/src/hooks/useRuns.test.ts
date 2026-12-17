import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";
import type { Run } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
  },
}));

import { useRuns } from "./useRuns.ts";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as { getRuns: ReturnType<typeof vi.fn> };

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor() {
    MockEventSource.instances.push(this);
  }
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "r1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "acme/repo",
    branchName: null,
    prNumber: null,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  MockEventSource.instances = [];
  vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useRuns", () => {
  it("starts in a loading state and resolves with the fetched runs", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun()] });
    const { result } = renderHook(() => useRuns());

    expect(result.current.loading).toBe(true);

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.runs).toEqual([makeRun()]);
    expect(result.current.error).toBeNull();
  });

  it("passes the stateFilter through to api.getRuns", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderHook(() => useRuns("Done"));
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledWith("Done"));
  });

  it("sets an error message when the fetch rejects with an Error", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("boom");
    expect(result.current.runs).toEqual([]);
  });

  it("falls back to a default error message for a non-Error rejection", async () => {
    mockApi.getRuns.mockRejectedValue("not an error object");
    const { result } = renderHook(() => useRuns());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe("Failed to fetch runs");
  });

  it("clears a prior error on a successful refetch", async () => {
    mockApi.getRuns.mockRejectedValueOnce(new Error("boom"));
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.error).toBe("boom"));

    mockApi.getRuns.mockResolvedValueOnce({ runs: [makeRun()] });
    await act(async () => {
      await result.current.refetch();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.runs).toEqual([makeRun()]);
  });

  it("refetches the run list when a run:created SSE event arrives", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderHook(() => useRuns());
    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(1));

    const source = MockEventSource.instances[0]!;
    await act(async () => {
      source.onmessage!({ data: JSON.stringify({ type: "run:created", runId: "r2" }) });
    });

    await waitFor(() => expect(mockApi.getRuns).toHaveBeenCalledTimes(2));
  });

  it("updates a matching run's state in place on run:state-changed without refetching", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun({ id: "r1", state: "Implementing" })] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:state-changed", runId: "r1", to: "Done" }),
      });
    });

    expect(result.current.runs[0]!.state).toBe("Done");
    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
  });

  it("ignores an SSE event whose type matches neither run:created nor run:state-changed", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [makeRun({ id: "r1", state: "Implementing" })] });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "process:started", runId: "r1" }),
      });
    });

    expect(mockApi.getRuns).toHaveBeenCalledTimes(1);
    expect(result.current.runs[0]!.state).toBe("Implementing");
  });

  it("leaves non-matching runs untouched on run:state-changed", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [makeRun({ id: "r1", state: "Implementing" }), makeRun({ id: "r2", state: "Planning" })],
    });
    const { result } = renderHook(() => useRuns());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.onmessage!({
        data: JSON.stringify({ type: "run:state-changed", runId: "r1", to: "Done" }),
      });
    });

    expect(result.current.runs.find((r) => r.id === "r2")!.state).toBe("Planning");
  });
});
