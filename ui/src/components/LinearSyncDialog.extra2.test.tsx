import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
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

const issueA = {
  id: "issue-a",
  title: "First issue",
  description: "",
  state: "Todo",
  labels: [],
  priority: 2,
};
const issueB = {
  id: "issue-b",
  title: "Second issue",
  description: "",
  state: "Todo",
  labels: [],
  priority: 2,
};

describe("LinearSyncDialog extra2 coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sseCallback = null;
  });

  it("renders nothing when open is false", () => {
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [] });
    const { container } = render(
      <LinearSyncDialog open={false} onClose={vi.fn()} onIngested={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("surfaces an error message when fetchPendingIssues rejects", async () => {
    mockApi.fetchPendingIssues.mockRejectedValue(new Error("Linear API down"));
    render(<LinearSyncDialog open={true} onClose={vi.fn()} onIngested={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/Linear API down/i)).toBeTruthy());
  });

  it("toggleAll deselects every issue, then reselects every issue", async () => {
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA, issueB] });
    render(<LinearSyncDialog open={true} onClose={vi.fn()} onIngested={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

    const selectAll = screen.getByRole("checkbox", { name: /select all/i }) as HTMLInputElement;
    expect(selectAll.checked).toBe(true);

    await userEvent.click(selectAll);
    expect(selectAll.checked).toBe(false);
    const itemCheckboxes = screen.getAllByRole("checkbox").filter((c) => c !== selectAll);
    itemCheckboxes.forEach((c) => expect((c as HTMLInputElement).checked).toBe(false));

    await userEvent.click(selectAll);
    expect(selectAll.checked).toBe(true);
    itemCheckboxes.forEach((c) => expect((c as HTMLInputElement).checked).toBe(true));
  });

  it("toggleOne re-checks a previously unchecked issue", async () => {
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA, issueB] });
    render(<LinearSyncDialog open={true} onClose={vi.fn()} onIngested={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

    const checkbox = screen.getAllByRole("checkbox")[1] as HTMLInputElement;
    await userEvent.click(checkbox);
    expect(checkbox.checked).toBe(false);
    await userEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
  });

  it("ignores SSE events that aren't run:created, lack an issueId, or reference an unrelated issue", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA] });
      mockApi.ingestIssues.mockReturnValue(new Promise(() => {}));
      const onClose = vi.fn();

      render(
        <LinearSyncDialog open={true} onClose={onClose} onIngested={vi.fn()} />,
      );
      await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

      await userEvent.click(screen.getByRole("button", { name: /start 1 run/i }));

      fireSSE({ type: "other:event" } as unknown as DashboardEvent);
      fireSSE({ type: "run:created", runId: "r1" } as unknown as DashboardEvent);
      fireSSE({ type: "run:created", runId: "r2", issueId: "unrelated-issue" });

      await act(async () => {
        vi.advanceTimersByTime(700);
      });

      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores maybeAutoClose when there is no ingest in progress (handleSSE fires before Start is clicked)", async () => {
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA] });
    const onClose = vi.fn();
    render(<LinearSyncDialog open={true} onClose={onClose} onIngested={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

    // No Start click yet, so pendingIdsRef is empty; this must be a no-op.
    fireSSE({ type: "run:created", runId: "r1", issueId: issueA.id });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("does not schedule a second min-delay timer when maybeAutoClose is invoked again while one is pending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA, issueB] });
      mockApi.ingestIssues.mockReturnValue(new Promise(() => {}));
      const onClose = vi.fn();

      render(<LinearSyncDialog open={true} onClose={onClose} onIngested={vi.fn()} />);
      await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

      await userEvent.click(screen.getByRole("button", { name: /start 2 runs/i }));

      // First SSE event observed quickly (before MIN_LOADER_MS) schedules the
      // delayed close. A second maybeAutoClose trigger (via another SSE
      // event) while that timer is still pending must hit the
      // already-scheduled guard rather than starting a second timer.
      fireSSE({ type: "run:created", runId: "r1", issueId: issueA.id });
      fireSSE({ type: "run:created", runId: "r2", issueId: issueB.id });
      // All pending issues are now seen and the delay timer is scheduled;
      // trigger maybeAutoClose a second time while it's still pending to
      // exercise the "already scheduled" guard rather than starting a
      // second timer.
      fireSSE({ type: "run:created", runId: "r1", issueId: issueA.id });

      await act(async () => {
        vi.advanceTimersByTime(700);
      });

      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to a generic message when ingestIssues rejects with a non-Error value", async () => {
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA] });
    mockApi.ingestIssues.mockRejectedValue("some string failure");
    render(<LinearSyncDialog open={true} onClose={vi.fn()} onIngested={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

    await userEvent.click(screen.getByRole("button", { name: /start 1 run/i }));

    await waitFor(() => expect(screen.getByText(/Failed to ingest issues/i)).toBeTruthy());
  });

  it("does not call onIngested when the ingest succeeds but nothing was started (all skipped)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA] });
      mockApi.ingestIssues.mockResolvedValue({ ok: true, started: [], skipped: [issueA.id] });
      const onIngested = vi.fn();
      const onClose = vi.fn();

      render(
        <LinearSyncDialog open={true} onClose={onClose} onIngested={onIngested} />,
      );
      await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

      await userEvent.click(screen.getByRole("button", { name: /start 1 run/i }));

      await act(async () => {
        vi.advanceTimersByTime(700);
      });

      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
      expect(onIngested).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears a pending min-delay timer when the dialog is re-opened mid-flight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA] });
      mockApi.ingestIssues.mockReturnValue(new Promise(() => {}));
      const onClose = vi.fn();

      const { rerender } = render(
        <LinearSyncDialog open={true} onClose={onClose} onIngested={vi.fn()} />,
      );
      await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

      await userEvent.click(screen.getByRole("button", { name: /start 1 run/i }));
      // The single pending issue is seen immediately (allSeen), so
      // maybeAutoClose schedules a MIN_LOADER_MS delay timer instead of
      // closing right away.
      fireSSE({ type: "run:created", runId: "r1", issueId: issueA.id });

      // Re-opening (close then open again) must clear that pending timer
      // instead of letting it fire a stale close later.
      rerender(<LinearSyncDialog open={false} onClose={onClose} onIngested={vi.fn()} />);
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA] });
      rerender(<LinearSyncDialog open={true} onClose={onClose} onIngested={vi.fn()} />);

      await act(async () => {
        vi.advanceTimersByTime(5000);
      });

      expect(onClose).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the min-delay timer on unmount without throwing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockApi.fetchPendingIssues.mockResolvedValue({ issues: [issueA, issueB] });
      mockApi.ingestIssues.mockReturnValue(new Promise(() => {}));

      const { unmount } = render(
        <LinearSyncDialog open={true} onClose={vi.fn()} onIngested={vi.fn()} />,
      );
      await waitFor(() => expect(screen.getByText(issueA.title)).toBeTruthy());

      await userEvent.click(screen.getByRole("button", { name: /start 2 runs/i }));
      fireSSE({ type: "run:created", runId: "r1", issueId: issueA.id });

      expect(() => unmount()).not.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });
});
