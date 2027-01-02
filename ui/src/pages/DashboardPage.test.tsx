import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Run } from "@/api/client.ts";

const mockUseRuns = vi.fn();
vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => mockUseRuns(),
}));

let syncDialogProps: Record<string, unknown> = {};
vi.mock("@/components/LinearSyncDialog.tsx", () => ({
  LinearSyncDialog: (props: Record<string, unknown>) => {
    syncDialogProps = props;
    return props.open ? <div data-testid="sync-dialog">Sync Dialog Open</div> : null;
  },
}));

vi.mock("@/components/IngestSummaryBanner.tsx", () => ({
  IngestSummaryBanner: ({
    started,
    skipped,
    onDismiss,
  }: {
    started: number;
    skipped: number;
    onDismiss: () => void;
  }) => (
    <div data-testid="ingest-banner">
      Started {started}, Skipped {skipped}
      <button onClick={onDismiss}>Dismiss</button>
    </div>
  ),
}));

import { DashboardPage } from "./DashboardPage.tsx";

function makeRun(overrides: Partial<Run>): Run {
  return {
    id: "run-1",
    linearIssueId: "lin-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: null,
    repo: "acme/app",
    branchName: null,
    prNumber: null,
    state: "Planning",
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
    ...overrides,
  };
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
    syncDialogProps = {};
  });

  it("shows a loading indicator while runs are loading", () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: true, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.getByText("Loading runs...")).toBeDefined();
  });

  it("shows the error message instead of the table when the fetch failed", () => {
    mockUseRuns.mockReturnValue({
      runs: [],
      loading: false,
      error: "network down",
      refetch: vi.fn(),
    });
    renderPage();
    expect(screen.getByText("network down")).toBeDefined();
  });

  it("renders the runs table and accurate per-category stat counts", () => {
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun({ id: "r1", state: "Planning" }),
        makeRun({ id: "r2", state: "Done" }),
        makeRun({ id: "r3", state: "AIBlocked" }),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByText("3")).toBeDefined(); // Total
    const activeStat = screen.getAllByText("Active")[0].previousSibling;
    expect(activeStat?.textContent).toBe("1");
    const blockedStat = screen.getAllByText("Blocked")[0].previousSibling;
    expect(blockedStat?.textContent).toBe("1");
    const doneStat = screen.getAllByText("Done")[0].previousSibling;
    expect(doneStat?.textContent).toBe("1");
  });

  it("filters the visible runs by category when a filter chip is clicked", async () => {
    mockUseRuns.mockReturnValue({
      runs: [
        makeRun({ id: "r1", state: "Planning", linearIssueTitle: "Planning run" }),
        makeRun({ id: "r2", state: "Done", linearIssueTitle: "Done run" }),
      ],
      loading: false,
      error: null,
      refetch: vi.fn(),
    });
    renderPage();

    expect(screen.getByText("Planning run")).toBeDefined();
    expect(screen.getByText("Done run")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText("Planning run")).toBeNull();
    expect(screen.getByText("Done run")).toBeDefined();
  });

  it("opens the Linear sync dialog when 'Sync from Linear' is clicked", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();
    expect(screen.queryByTestId("sync-dialog")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();
  });

  it("shows the ingest summary banner after onIngestComplete fires, with the reported counts", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    const onIngestComplete = syncDialogProps.onIngestComplete as (s: {
      started: number;
      skipped: number;
    }) => void;
    act(() => {
      onIngestComplete({ started: 2, skipped: 1 });
    });

    expect(screen.getByTestId("ingest-banner").textContent).toBe("Started 2, Skipped 1Dismiss");

    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("ingest-banner")).toBeNull();
  });

  it("closes the sync dialog via its onClose callback", async () => {
    mockUseRuns.mockReturnValue({ runs: [], loading: false, error: null, refetch: vi.fn() });
    renderPage();

    await userEvent.click(screen.getByRole("button", { name: /Sync from Linear/ }));
    expect(screen.getByTestId("sync-dialog")).toBeDefined();

    act(() => {
      (syncDialogProps.onClose as () => void)();
    });
    expect(screen.queryByTestId("sync-dialog")).toBeNull();
  });
});
