import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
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
    onClose,
    onIngestComplete,
  }: {
    open: boolean;
    onClose: () => void;
    onIngestComplete: (s: { started: number; skipped: number }) => void;
  }) =>
    open ? (
      <div data-testid="sync-dialog">
        <button onClick={onClose}>Close Sync Dialog</button>
        <button onClick={() => onIngestComplete({ started: 1, skipped: 0 })}>
          Simulate Ingest
        </button>
      </div>
    ) : null,
}));

vi.mock("@/components/IngestSummaryBanner.tsx", () => ({
  IngestSummaryBanner: ({ onDismiss }: { onDismiss: () => void }) => (
    <div data-testid="ingest-banner">
      <button onClick={onDismiss}>Dismiss</button>
    </div>
  ),
}));

const mockUseRuns = useRuns as unknown as ReturnType<typeof vi.fn>;

describe("DashboardPage extra coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("falls back to the 'idle' category for a run state absent from the category map", () => {
    mockUseRuns.mockReturnValue({
      runs: [{ id: "r1", state: "SomeUnmappedState" }],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<DashboardPage />);
    const statsBar = screen.getByText("Total").closest(".grid") as HTMLElement;
    const stats = within(statsBar);
    // Unmapped state falls into "idle", which isn't one of the 4 named
    // buckets, so none of Active/Awaiting/Blocked/Done should count it.
    expect(stats.getByText("Active").previousSibling?.textContent).toBe("0");
    expect(stats.getByText("Awaiting").previousSibling?.textContent).toBe("0");
    expect(stats.getByText("Blocked").previousSibling?.textContent).toBe("0");
    expect(stats.getByText("Done").previousSibling?.textContent).toBe("0");
    expect(stats.getByText("Total").previousSibling?.textContent).toBe("1");
  });

  it("closes the sync dialog via its onClose callback", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /close sync dialog/i }));
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });

  it("dismisses the ingest banner via its onDismiss callback", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    render(<DashboardPage />);

    await userEvent.click(screen.getByRole("button", { name: /sync from linear/i }));
    await userEvent.click(screen.getByRole("button", { name: /simulate ingest/i }));
    expect(screen.getByTestId("ingest-banner")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /dismiss/i }));
    expect(screen.queryByTestId("ingest-banner")).toBeNull();
  });
});
