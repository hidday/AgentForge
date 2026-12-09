import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LinearSyncDialog } from "./LinearSyncDialog.tsx";
import type { DashboardEvent } from "@/hooks/useSSE.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    fetchPendingIssues: vi.fn(),
    ingestIssues: vi.fn(),
  },
}));

let sseCallback: ((event: DashboardEvent) => void) | null = null;

vi.mock("@/hooks/useSSE.ts", async () => {
  const actual =
    await vi.importActual<typeof import("@/hooks/useSSE.ts")>("@/hooks/useSSE.ts");
  return {
    ...actual,
    useSSE: (cb: (event: DashboardEvent) => void) => {
      sseCallback = cb;
    },
  };
});

import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  fetchPendingIssues: ReturnType<typeof vi.fn>;
  ingestIssues: ReturnType<typeof vi.fn>;
};

function fireSSE(event: DashboardEvent) {
  if (!sseCallback) throw new Error("SSE callback not registered yet");
  act(() => {
    sseCallback!(event);
  });
}

const issueWithProjectAndLabels = {
  id: "issue-a",
  title: "First issue",
  description: "",
  state: "Todo",
  labels: ["backend", "urgent-fix"],
  priority: 1,
  project: "Core Platform",
};

describe("LinearSyncDialog extra coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = null;
  });

  it("renders the project tag and labels for an issue, and toggles one checkbox off", async () => {
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueWithProjectAndLabels] });
    render(
      <LinearSyncDialog open={true} onClose={vi.fn()} onIngested={vi.fn()} />,
    );
    await waitFor(() => expect(screen.getByText("First issue")).toBeTruthy());
    expect(screen.getByText("Core Platform")).toBeTruthy();
    expect(screen.getByText("backend")).toBeTruthy();
    expect(screen.getByText("Urgent")).toBeTruthy();

    const checkbox = screen.getAllByRole("checkbox")[1] as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    await userEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
  });

  it("fires the authoritative onIngestComplete after an SSE-triggered auto-close resolves with the real counts", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueWithProjectAndLabels] });
      let resolveIngest!: (value: { ok: boolean; started: string[]; skipped: string[] }) => void;
      mockApi.ingestIssues.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveIngest = resolve;
          }),
      );

      const onIngested = vi.fn();
      const onIngestComplete = vi.fn();
      const onClose = vi.fn();

      render(
        <LinearSyncDialog
          open={true}
          onClose={onClose}
          onIngested={onIngested}
          onIngestComplete={onIngestComplete}
        />,
      );

      await waitFor(() => expect(screen.getByText("First issue")).toBeTruthy());

      await userEvent.click(screen.getByRole("button", { name: /Start 1 Run/ }));

      // Observe the issue via SSE before the HTTP response lands, and let the
      // minimum loader delay elapse so the optimistic auto-close fires.
      fireSSE({ type: "run:created", runId: "r1", issueId: issueWithProjectAndLabels.id });
      await act(async () => {
        vi.advanceTimersByTime(700);
      });
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(onIngestComplete).toHaveBeenCalledWith({ started: 1, skipped: 0 });

      // Now the HTTP response resolves with the authoritative counts.
      await act(async () => {
        resolveIngest({ ok: true, started: [issueWithProjectAndLabels.id], skipped: [] });
      });

      expect(onIngested).toHaveBeenCalledOnce();
      expect(onIngestComplete).toHaveBeenLastCalledWith({ started: 1, skipped: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});
