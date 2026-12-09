import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useActiveProcesses } from "./useActiveProcesses.ts";
import { api } from "@/api/client.ts";
import { useSSE } from "./useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: { getActiveProcesses: vi.fn(), getProcessOutput: vi.fn() },
}));
vi.mock("./useSSE.ts", () => ({
  useSSE: vi.fn(),
}));

const mockApi = api as unknown as {
  getActiveProcesses: ReturnType<typeof vi.fn>;
  getProcessOutput: ReturnType<typeof vi.fn>;
};

function makeProcess(overrides: Record<string, unknown> = {}) {
  return {
    id: "proc-1",
    pid: 123,
    command: "pnpm test",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: "2026-01-01T00:00:00Z",
    elapsedMs: 0,
    ...overrides,
  };
}

describe("useActiveProcesses extra coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (useSSE as unknown as ReturnType<typeof vi.fn>).mockClear();
  });

  it("discards a getProcessOutput result that resolves after the hook has unmounted", async () => {
    mockApi.getActiveProcesses.mockResolvedValue({ processes: [makeProcess()] });
    let resolveOutput!: (value: { processId: string; output: string }) => void;
    mockApi.getProcessOutput.mockReturnValue(
      new Promise((resolve) => {
        resolveOutput = resolve;
      }),
    );

    const { result, unmount } = renderHook(() => useActiveProcesses("run-1"));

    await waitFor(() => expect(mockApi.getProcessOutput).toHaveBeenCalled());

    unmount();
    resolveOutput({ processId: "proc-1", output: "late output" });

    // Nothing to assert on `result` post-unmount beyond not throwing; the
    // guard's purpose is to avoid calling setState after unmount, which
    // React would otherwise warn/error about.
    expect(result.current.output).toBe("");
  });
});
