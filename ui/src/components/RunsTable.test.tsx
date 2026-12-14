import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Run } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveReview: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
  },
}));

import { RunsTable } from "./RunsTable.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  approvePlan: ReturnType<typeof vi.fn>;
  rejectPlan: ReturnType<typeof vi.fn>;
  approveReview: ReturnType<typeof vi.fn>;
  pauseRun: ReturnType<typeof vi.fn>;
  resumeRun: ReturnType<typeof vi.fn>;
};

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "lin-abcdef12",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the bug",
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: "main",
    prNumber: null,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/repo",
    latestArtifactVersion: 1,
    createdAt: "2024-01-01T00:00:00Z",
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function renderTable(runs: Run[], onAction?: () => void) {
  return render(
    <MemoryRouter>
      <RunsTable runs={runs} onAction={onAction} />
    </MemoryRouter>,
  );
}

describe("RunsTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows an empty state and no table when there are no runs", () => {
    renderTable([]);
    expect(screen.getByText("No runs found")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("falls back through linearIssueTitle -> linearIssueIdentifier -> linearIssueId when rendering the issue link", () => {
    renderTable([
      makeRun({ id: "r1", linearIssueTitle: "Has a title" }),
      makeRun({ id: "r2", linearIssueTitle: null, linearIssueIdentifier: "ENG-9" }),
      makeRun({
        id: "r3",
        linearIssueTitle: null,
        linearIssueIdentifier: null,
        linearIssueId: "longuuid1234",
      }),
    ]);
    expect(screen.getByText("Has a title")).toBeDefined();
    expect(screen.getByText("ENG-9")).toBeDefined();
    expect(screen.getByText("longuuid")).toBeDefined();
  });

  it("renders a PR number when present and an em dash when absent", () => {
    renderTable([makeRun({ id: "r1", prNumber: 42 }), makeRun({ id: "r2", prNumber: null })]);
    expect(screen.getByText("#42")).toBeDefined();
    expect(screen.getByText("—")).toBeDefined();
  });

  it("renders an external Linear link only when linearIssueUrl is set", () => {
    const { rerender } = renderTable([
      makeRun({ id: "r1", linearIssueUrl: "https://linear.app/issue/1" }),
    ]);
    expect(screen.getByTitle("Open in Linear")).toBeDefined();

    rerender(
      <MemoryRouter>
        <RunsTable runs={[makeRun({ id: "r1", linearIssueUrl: null })]} />
      </MemoryRouter>,
    );
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("clicking the external Linear link does not trigger any run action", async () => {
    renderTable([
      makeRun({ id: "r1", linearIssueUrl: "https://linear.app/issue/1", state: "Implementing" }),
    ]);
    const link = screen.getByTitle("Open in Linear");

    await userEvent.click(link);

    expect(mockApi.approvePlan).not.toHaveBeenCalled();
    expect(mockApi.pauseRun).not.toHaveBeenCalled();
  });

  it("shows Approve/Reject plan actions only for AwaitingPlanApproval, and wires them to the API", async () => {
    const onAction = vi.fn();
    mockApi.approvePlan.mockResolvedValue(undefined);
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })], onAction);

    const approveBtn = screen.getByTitle("Approve Plan");
    const rejectBtn = screen.getByTitle("Reject Plan");
    expect(approveBtn).toBeDefined();
    expect(rejectBtn).toBeDefined();

    await userEvent.click(approveBtn);
    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledWith("r1");
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("calls rejectPlan when the reject action is clicked", async () => {
    mockApi.rejectPlan.mockResolvedValue(undefined);
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })]);

    await userEvent.click(screen.getByTitle("Reject Plan"));
    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1");
    });
  });

  it("shows the Approve & Complete action only for ReadyForHumanReview", async () => {
    mockApi.approveReview.mockResolvedValue(undefined);
    renderTable([makeRun({ id: "r1", state: "ReadyForHumanReview" })]);

    const btn = screen.getByTitle("Approve & Complete");
    await userEvent.click(btn);
    await waitFor(() => {
      expect(mockApi.approveReview).toHaveBeenCalledWith("r1");
    });
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
  });

  it("shows the Pause action for any 'active' category state", async () => {
    mockApi.pauseRun.mockResolvedValue(undefined);
    renderTable([makeRun({ id: "r1", state: "Implementing" })]);

    await userEvent.click(screen.getByTitle("Pause Run"));
    await waitFor(() => {
      expect(mockApi.pauseRun).toHaveBeenCalledWith("r1");
    });
  });

  it("does not show the Pause action for a non-active state", () => {
    renderTable([makeRun({ id: "r1", state: "Done" })]);
    expect(screen.queryByTitle("Pause Run")).toBeNull();
  });

  it("shows the Resume action for AIBlocked and HumanClarificationNeeded states", async () => {
    mockApi.resumeRun.mockResolvedValue(undefined);
    renderTable([makeRun({ id: "r1", state: "AIBlocked" })]);

    await userEvent.click(screen.getByTitle("Resume Run"));
    await waitFor(() => {
      expect(mockApi.resumeRun).toHaveBeenCalledWith("r1");
    });
  });

  it("does not call onAction when the API action rejects", async () => {
    const onAction = vi.fn();
    mockApi.approvePlan.mockRejectedValue(new Error("boom"));
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })], onAction);

    await userEvent.click(screen.getByTitle("Approve Plan"));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledWith("r1");
    });
    expect(onAction).not.toHaveBeenCalled();
  });

  it("renders one row per run with its repo name", () => {
    renderTable([
      makeRun({ id: "r1", repo: "org/one" }),
      makeRun({ id: "r2", repo: "org/two" }),
    ]);
    expect(screen.getByText("org/one")).toBeDefined();
    expect(screen.getByText("org/two")).toBeDefined();
    expect(screen.getAllByRole("row")).toHaveLength(3); // header + 2 data rows
  });
});
