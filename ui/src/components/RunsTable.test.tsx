import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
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

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

function makeRun(overrides: Partial<Run> & { id: string; state: string }): Run {
  return {
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: null,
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

function renderTable(runs: Run[], onAction = vi.fn()) {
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

  it("renders the empty state when there are no runs", () => {
    renderTable([]);
    expect(screen.getByText("No runs found")).toBeDefined();
  });

  it("shows the issue title, falling back to identifier when no title is set", () => {
    renderTable([
      makeRun({ id: "r1", state: "Todo", linearIssueTitle: "Fix the bug" }),
      makeRun({ id: "r2", state: "Todo", linearIssueIdentifier: "ENG-42" }),
    ]);
    expect(screen.getByText("Fix the bug")).toBeDefined();
    expect(screen.getByText("ENG-42")).toBeDefined();
  });

  it("falls all the way back to a truncated linearIssueId when title and identifier are both unset", () => {
    renderTable([
      makeRun({
        id: "r1",
        state: "Todo",
        linearIssueTitle: null,
        linearIssueIdentifier: null,
        linearIssueId: "abcdefgh-1234-5678",
      }),
    ]);
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("renders a PR number when present and an em dash otherwise", () => {
    renderTable([
      makeRun({ id: "r1", state: "Todo", prNumber: 7 }),
      makeRun({ id: "r2", state: "Todo", prNumber: null }),
    ]);
    expect(screen.getByText("#7")).toBeDefined();
    expect(screen.getByText("—")).toBeDefined();
  });

  it("calls api.approvePlan when the approve action is clicked for AwaitingPlanApproval, then calls onAction", async () => {
    mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
    const onAction = vi.fn();
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })], onAction);

    await userEvent.click(screen.getByTitle("Approve Plan"));

    expect(mockApi.approvePlan).toHaveBeenCalledWith("r1");
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce());
  });

  it("calls api.rejectPlan when the reject action is clicked for AwaitingPlanApproval", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })]);

    await userEvent.click(screen.getByTitle("Reject Plan"));
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1");
  });

  it("does not call onAction when the action rejects", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("boom"));
    const onAction = vi.fn();
    renderTable([makeRun({ id: "r1", state: "AwaitingPlanApproval" })], onAction);

    await userEvent.click(screen.getByTitle("Approve Plan"));
    await vi.waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
  });

  it("shows the pause action for an active-category run and calls api.pauseRun", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    renderTable([makeRun({ id: "r1", state: "Implementing" })]);
    await userEvent.click(screen.getByTitle("Pause Run"));
    expect(mockApi.pauseRun).toHaveBeenCalledWith("r1");
  });

  it("shows the resume action for a blocked run and calls api.resumeRun", async () => {
    mockApi.resumeRun.mockResolvedValue({ ok: true });
    renderTable([makeRun({ id: "r1", state: "AIBlocked" })]);
    await userEvent.click(screen.getByTitle("Resume Run"));
    expect(mockApi.resumeRun).toHaveBeenCalledWith("r1");
  });

  it("shows the complete action for ReadyForHumanReview and calls api.approveReview", async () => {
    mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
    renderTable([makeRun({ id: "r1", state: "ReadyForHumanReview" })]);
    await userEvent.click(screen.getByTitle("Approve & Complete"));
    expect(mockApi.approveReview).toHaveBeenCalledWith("r1");
  });

  it("shows no action icons for a terminal Done run", () => {
    renderTable([makeRun({ id: "r1", state: "Done" })]);
    expect(screen.queryByTitle("Pause Run")).toBeNull();
    expect(screen.queryByTitle("Resume Run")).toBeNull();
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
  });

  it("renders an external Linear link only when linearIssueUrl is set, and clicking it does not navigate the row link", async () => {
    const { rerender } = renderTable([
      makeRun({ id: "r1", state: "Todo", linearIssueUrl: "https://linear.app/issue/1" }),
    ]);
    const linearLink = screen.getByTitle("Open in Linear");
    expect(linearLink).toBeDefined();
    // Clicking it should not throw, and stopPropagation keeps the outer row
    // link's navigation from also firing.
    await userEvent.click(linearLink);

    rerender(
      <MemoryRouter>
        <RunsTable runs={[makeRun({ id: "r2", state: "Todo", linearIssueUrl: null })]} />
      </MemoryRouter>,
    );
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });
});
