import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Run } from "@/api/client.ts";

vi.mock("@/api/client.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/client.ts")>();
  return {
    ...actual,
    api: {
      approvePlan: vi.fn(),
      rejectPlan: vi.fn(),
      approveReview: vi.fn(),
      pauseRun: vi.fn(),
      resumeRun: vi.fn(),
    },
  };
});

import { RunsTable } from "./RunsTable.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as {
  approvePlan: ReturnType<typeof vi.fn>;
  rejectPlan: ReturnType<typeof vi.fn>;
  approveReview: ReturnType<typeof vi.fn>;
  pauseRun: ReturnType<typeof vi.fn>;
  resumeRun: ReturnType<typeof vi.fn>;
};

function makeRun(overrides: Partial<Run> & { id: string; state: string }): Run {
  return {
    linearIssueId: "issue-12345678",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "my-repo",
    branchName: null,
    prNumber: null,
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

  it("shows an empty state when there are no runs", () => {
    renderTable([]);
    expect(screen.getByText("No runs found")).toBeDefined();
  });

  it("shows the issue title when present, falling back to identifier then truncated id", () => {
    renderTable([
      makeRun({ id: "r1", state: "Todo", linearIssueTitle: "Fix the bug" }),
      makeRun({ id: "r2", state: "Todo", linearIssueIdentifier: "ENG-42" }),
      makeRun({ id: "r3", state: "Todo", linearIssueId: "abcdefgh12345" }),
    ]);
    expect(screen.getByText("Fix the bug")).toBeDefined();
    expect(screen.getByText("ENG-42")).toBeDefined();
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("shows a Linear external link only when linearIssueUrl is set", async () => {
    renderTable([
      makeRun({ id: "r1", state: "Todo", linearIssueUrl: "https://linear.app/issue/1" }),
      makeRun({ id: "r2", state: "Todo" }),
    ]);
    const links = screen.getAllByTitle("Open in Linear");
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute("href")).toBe("https://linear.app/issue/1");

    // Clicking it should not throw (it stops propagation to any row-level handler).
    await userEvent.click(links[0]!);
  });

  it("shows the PR number when present, or an em-dash when absent", () => {
    renderTable([
      makeRun({ id: "r1", state: "Todo", prNumber: 42 }),
      makeRun({ id: "r2", state: "Todo", prNumber: null }),
    ]);
    expect(screen.getByText("#42")).toBeDefined();
    expect(screen.getByText("—")).toBeDefined();
  });

  it("shows approve/reject plan actions for AwaitingPlanApproval and calls the API with the run id", async () => {
    mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
    const onAction = vi.fn();
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })], onAction);

    await userEvent.click(screen.getByTitle("Approve Plan"));
    await waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalledWith("r1"));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));

    expect(screen.getByTitle("Reject Plan")).toBeDefined();
  });

  it("calls rejectPlan when the reject button is clicked", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })]);
    await userEvent.click(screen.getByTitle("Reject Plan"));
    await waitFor(() => expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1"));
  });

  it("shows an Approve & Complete action for ReadyForHumanReview", async () => {
    mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
    renderTable([makeRun({ id: "r1", state: "ReadyForHumanReview" })]);
    await userEvent.click(screen.getByTitle("Approve & Complete"));
    await waitFor(() => expect(mockApi.approveReview).toHaveBeenCalledWith("r1"));
  });

  it("shows a pause action for any active-category state", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    renderTable([makeRun({ id: "r1", state: "Implementing" })]);
    await userEvent.click(screen.getByTitle("Pause Run"));
    await waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith("r1"));
  });

  it.each(["AIBlocked", "HumanClarificationNeeded"])(
    "shows a resume action for %s",
    async (state) => {
      mockApi.resumeRun.mockResolvedValue({ ok: true });
      renderTable([makeRun({ id: "r1", state })]);
      await userEvent.click(screen.getByTitle("Resume Run"));
      await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith("r1"));
    },
  );

  it("shows no state-specific action buttons for a terminal Done run", () => {
    renderTable([makeRun({ id: "r1", state: "Done" })]);
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    expect(screen.queryByTitle("Pause Run")).toBeNull();
    expect(screen.queryByTitle("Resume Run")).toBeNull();
  });

  it("swallows an action error without calling onAction", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("fail"));
    const onAction = vi.fn();
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })], onAction);

    await userEvent.click(screen.getByTitle("Approve Plan"));
    await waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
  });

  it("renders a link to the run detail page for every row", () => {
    renderTable([makeRun({ id: "r1", state: "Todo" })]);
    const links = screen.getAllByRole("link");
    expect(links.some((l) => l.getAttribute("href") === "/runs/r1")).toBe(true);
  });
});
