import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Run } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn(),
    fetchPendingIssues: vi.fn(),
    ingestIssues: vi.fn(),
  },
}));

import { DashboardPage } from "./DashboardPage.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  getRuns: ReturnType<typeof vi.fn>;
  fetchPendingIssues: ReturnType<typeof vi.fn>;
  ingestIssues: ReturnType<typeof vi.fn>;
};

class FakeEventSource {
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: null,
    linearIssueTitle: "Add auth middleware",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: "Todo",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardPage />
    </MemoryRouter>,
  );
}

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("EventSource", FakeEventSource as unknown as typeof EventSource);
    mockApi.fetchPendingIssues.mockResolvedValue({ issues: [] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a loading indicator while runs are being fetched", async () => {
    let resolveRuns!: (v: { runs: Run[] }) => void;
    mockApi.getRuns.mockReturnValue(
      new Promise((res) => {
        resolveRuns = res;
      }),
    );

    renderDashboard();
    expect(screen.getByText(/loading runs/i)).toBeDefined();

    resolveRuns({ runs: [] });
    await waitFor(() => {
      expect(screen.queryByText(/loading runs/i)).toBeNull();
    });
  });

  it("shows an error message when fetching runs fails", async () => {
    mockApi.getRuns.mockRejectedValue(new Error("Network down"));

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText(/network down/i)).toBeDefined();
    });
  });

  it("renders the runs table with fetched runs and correct stat counts", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        makeRun({ id: "r1", state: "Implementing" }),
        makeRun({ id: "r2", state: "Done" }),
        makeRun({ id: "r3", state: "AIBlocked" }),
      ],
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText("Agent Runs")).toBeDefined();
    });

    // Total stat reflects all 3 runs
    const totalLabel = screen.getByText("Total");
    expect(totalLabel.previousElementSibling?.textContent).toBe("3");

    // "Active"/"Done"/"Blocked" also appear as filter-button labels further
    // down the page, so the stat label (first match in DOM order) is [0].
    const activeLabel = screen.getAllByText("Active")[0]!;
    expect(activeLabel.previousElementSibling?.textContent).toBe("1");

    const doneLabel = screen.getAllByText("Done")[0]!;
    expect(doneLabel.previousElementSibling?.textContent).toBe("1");

    const blockedLabel = screen.getAllByText("Blocked")[0]!;
    expect(blockedLabel.previousElementSibling?.textContent).toBe("1");
  });

  it("filters the displayed runs when a filter button is clicked", async () => {
    mockApi.getRuns.mockResolvedValue({
      runs: [
        makeRun({ id: "r1", state: "Done", linearIssueTitle: "Done run" }),
        makeRun({ id: "r2", state: "Implementing", linearIssueTitle: "Active run" }),
      ],
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText("Done run")).toBeDefined();
      expect(screen.getByText("Active run")).toBeDefined();
    });

    const doneFilterBtn = screen.getByRole("button", { name: "Done" });
    await userEvent.click(doneFilterBtn);

    expect(screen.getByText("Done run")).toBeDefined();
    expect(screen.queryByText("Active run")).toBeNull();
  });

  it("opens the Linear sync dialog when 'Sync from Linear' is clicked", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });

    renderDashboard();

    await waitFor(() => {
      expect(screen.queryByText(/loading runs/i)).toBeNull();
    });

    const syncBtn = screen.getByRole("button", { name: /sync from linear/i });
    await userEvent.click(syncBtn);

    await waitFor(() => {
      expect(mockApi.fetchPendingIssues).toHaveBeenCalled();
    });
  });

  it("renders no stale ingest banner before any ingest has completed", async () => {
    mockApi.getRuns.mockResolvedValue({ runs: [] });
    renderDashboard();

    await waitFor(() => {
      expect(screen.queryByText(/loading runs/i)).toBeNull();
    });

    expect(screen.queryByText(/queued|skipped/i)).toBeNull();
  });
});
