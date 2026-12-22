import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn().mockResolvedValue({ runs: [] }),
    fetchPendingIssues: vi.fn(),
    ingestIssues: vi.fn(),
  },
}));

// DashboardPage owns the ingest-summary banner's show/dismiss/auto-dismiss
// logic; LinearSyncDialog's own internal ingest flow (fetching pending
// issues, selecting, calling api.ingestIssues) is covered by its own test
// file. Here we stub the dialog down to a button that invokes the
// `onIngestComplete` callback DashboardPage passes it, so we can test
// DashboardPage's reaction to that callback in isolation.
vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: ({
    onIngestComplete,
  }: {
    onIngestComplete?: (s: { started: number; skipped: number }) => void;
  }) => (
    <button onClick={() => onIngestComplete?.({ started: 2, skipped: 1 })}>
      fake-complete-ingest
    </button>
  ),
}));

import { DashboardPage } from "./DashboardPage.tsx";

class FakeEventSource {
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe("DashboardPage ingest-summary banner", () => {
  beforeEach(() => {
    vi.stubGlobal("EventSource", FakeEventSource as unknown as typeof EventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shows the banner with started/skipped counts after onIngestComplete fires, and dismiss hides it", async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.queryByText(/loading runs/i)).toBeNull();
    });

    await userEvent.click(screen.getByText("fake-complete-ingest"));

    const banner = await screen.findByRole("status");
    expect(banner.textContent).toContain("Started 2 runs");
    expect(banner.textContent).toContain("skipped 1");

    await userEvent.click(screen.getByLabelText("Dismiss"));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("auto-dismisses the banner after 5 seconds", async () => {
    // Fake timers must be installed before the state update that schedules
    // the auto-dismiss setTimeout, so it is actually mock-timer-driven.
    vi.useFakeTimers();
    renderDashboard();

    // Flush the initial (already-resolved) getRuns() fetch without relying
    // on RTL's real-timer-based waitFor polling.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByText(/loading runs/i)).toBeNull();

    fireEvent.click(screen.getByText("fake-complete-ingest"));
    expect(screen.getByRole("status")).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(screen.queryByRole("status")).toBeNull();
  });
});
