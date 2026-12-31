import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { DashboardPage } from "./DashboardPage.tsx";

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: vi.fn(),
}));

vi.mock("@/api/client.ts", () => ({
  api: {
    fetchPendingIssues: vi.fn().mockResolvedValue({ issues: [] }),
    ingestIssues: vi.fn(),
  },
}));

vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: ({
    open,
    onIngestComplete,
  }: {
    open: boolean;
    onIngestComplete: (s: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <button onClick={() => onIngestComplete({ started: 2, skipped: 1 })}>
        Simulate ingest complete
      </button>
    ) : null,
}));

import { useRuns } from "@/hooks/useRuns.ts";
const mockUseRuns = useRuns as unknown as ReturnType<typeof vi.fn>;

class FakeEventSource {
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a loading state while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Loading runs...")).toBeDefined();
  });

  it("shows an error message when the runs fetch fails", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "network error",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("network error")).toBeDefined();
  });

  it("renders the runs table and stat counts once loaded", () => {
    mockUseRuns.mockReturnValue({
      runs: [
        { id: "r1", state: "Implementing", linearIssueId: "a", repo: "x", updatedAt: new Date().toISOString() },
        { id: "r2", state: "Done", linearIssueId: "b", repo: "y", updatedAt: new Date().toISOString() },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByText("Agent Runs")).toBeDefined();
    const total = screen.getByText("Total").previousSibling as HTMLElement;
    expect(total.textContent).toBe("2");
  });

  it("filters the visible runs when a filter chip is clicked", async () => {
    mockUseRuns.mockReturnValue({
      runs: [
        { id: "r1", state: "Implementing", linearIssueId: "a", repo: "active-repo", updatedAt: new Date().toISOString() },
        { id: "r2", state: "Done", linearIssueId: "b", repo: "done-repo", updatedAt: new Date().toISOString() },
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByText("active-repo")).toBeDefined();
    expect(screen.getByText("done-repo")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Done" }));

    expect(screen.queryByText("active-repo")).toBeNull();
    expect(screen.getByText("done-repo")).toBeDefined();
  });

  it("opens the Linear sync dialog when 'Sync from Linear' is clicked", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    expect(screen.queryByText("Simulate ingest complete")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));

    expect(screen.getByText("Simulate ingest complete")).toBeDefined();
  });

  it("shows the ingest summary banner after a sync completes and lets it be dismissed", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    await userEvent.click(screen.getByText("Simulate ingest complete"));

    expect(screen.getByRole("status").textContent).toContain("Started 2 runs");
    expect(screen.getByRole("status").textContent).toContain("skipped 1");

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("auto-dismisses the ingest summary banner after a timeout", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    await userEvent.click(screen.getByText("Simulate ingest complete"));

    expect(screen.getByRole("status")).toBeDefined();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(screen.queryByRole("status")).toBeNull();
    vi.useRealTimers();
  });
});
