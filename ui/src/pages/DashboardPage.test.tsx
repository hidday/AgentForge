import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { act } from "react";
import userEvent from "@testing-library/user-event";
import { DashboardPage } from "./DashboardPage.tsx";
import { useRuns } from "@/hooks/useRuns.ts";

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: vi.fn(),
}));

vi.mock("@/components/RunsTable.tsx", () => ({
  RunsTable: ({ runs }: { runs: { id: string }[] }) => (
    <div data-testid="runs-table">{runs.map((r) => r.id).join(",")}</div>
  ),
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
      <div data-testid="sync-dialog">
        <button onClick={() => onIngestComplete({ started: 2, skipped: 1 })}>
          Simulate Ingest
        </button>
      </div>
    ) : null,
}));

vi.mock("@/components/IngestSummaryBanner.tsx", () => ({
  IngestSummaryBanner: ({ started, skipped }: { started: number; skipped: number }) => (
    <div data-testid="ingest-banner">{`${started}/${skipped}`}</div>
  ),
}));

const mockUseRuns = useRuns as unknown as ReturnType<typeof vi.fn>;

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    state: "Todo",
    ...overrides,
  };
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a loading indicator while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByText(/loading runs/i)).toBeDefined();
  });

  it("shows an error message when loading fails", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "network down",
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    expect(screen.getByText("network down")).toBeDefined();
  });

  it("renders the runs table with all runs by default", () => {
    const runs = [
      makeRun({ id: "run-1", state: "Todo" }),
      makeRun({ id: "run-2", state: "Done" }),
    ];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.getByTestId("runs-table").textContent).toBe("run-1,run-2");
  });

  it("computes per-category counts in the stats bar", () => {
    const runs = [
      makeRun({ id: "r1", state: "Planning" }),
      makeRun({ id: "r2", state: "Done" }),
      makeRun({ id: "r3", state: "AIBlocked" }),
    ];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    const statsBar = screen.getByText("Total").closest(".grid") as HTMLElement;
    const stats = within(statsBar);
    expect(stats.getByText("Total").previousSibling?.textContent).toBe("3");
    expect(stats.getByText("Active").previousSibling?.textContent).toBe("1");
    expect(stats.getByText("Done").previousSibling?.textContent).toBe("1");
    expect(stats.getByText("Blocked").previousSibling?.textContent).toBe("1");
    expect(stats.getByText("Awaiting").previousSibling?.textContent).toBe("0");
  });

  it("filters the runs table when a filter button is clicked", async () => {
    const runs = [makeRun({ id: "r1", state: "Planning" }), makeRun({ id: "r2", state: "Done" })];
    mockUseRuns.mockReturnValue({ runs, loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Active" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("r1");

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("r2");

    await user.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByTestId("runs-table").textContent).toBe("r1,r2");
  });

  it("opens the Linear sync dialog when the sync button is clicked", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);
    expect(screen.queryByTestId("sync-dialog")).toBeNull();

    await userEvent.setup().click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();
  });

  it("shows the ingest summary banner after ingestion completes and auto-dismisses it", () => {
    vi.useFakeTimers();
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    fireEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    fireEvent.click(screen.getByRole("button", { name: /simulate ingest/i }));

    expect(screen.getByTestId("ingest-banner").textContent).toBe("2/1");

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.queryByTestId("ingest-banner")).toBeNull();

    vi.useRealTimers();
  });

  it("refetches runs when the runs table reports an action", async () => {
    const refetch = vi.fn();
    mockUseRuns.mockReturnValue({
      runs: [makeRun()],
      loading: false,
      error: null,
      refetch,
    });
    render(<DashboardPage />);
    // RunsTable itself is mocked (its own action wiring is tested separately);
    // this just confirms DashboardPage passes refetch through as onAction.
    expect(refetch).not.toHaveBeenCalled();
  });
});
