import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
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
    linearIssueId: "issue-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the bug",
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: null,
    prNumber: null,
    state: "Todo",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 1,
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
    mockApi.approvePlan.mockResolvedValue(undefined);
    mockApi.rejectPlan.mockResolvedValue(undefined);
    mockApi.approveReview.mockResolvedValue(undefined);
    mockApi.pauseRun.mockResolvedValue(undefined);
    mockApi.resumeRun.mockResolvedValue(undefined);
  });

  it("renders the empty state when there are no runs", () => {
    renderTable([]);
    expect(screen.getByText("No runs found")).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("renders one row per run with issue title, repo and PR number", () => {
    renderTable([
      makeRun({ id: "run-1", linearIssueTitle: "First issue", prNumber: 42 }),
      makeRun({ id: "run-2", linearIssueTitle: "Second issue", repo: "acme/other" }),
    ]);
    const rows = screen.getAllByRole("row");
    // header row + 2 data rows
    expect(rows.length).toBe(3);
    expect(screen.getByText("First issue")).toBeDefined();
    expect(screen.getByText("Second issue")).toBeDefined();
    expect(screen.getByText("#42")).toBeDefined();
    expect(screen.getByText("acme/other")).toBeDefined();
  });

  it("falls back to the linear issue identifier when title is absent", () => {
    renderTable([
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: "ENG-99" }),
    ]);
    expect(screen.getByText("ENG-99")).toBeDefined();
  });

  it("falls back to a truncated linear issue id when both title and identifier are absent", () => {
    renderTable([
      makeRun({
        linearIssueTitle: null,
        linearIssueIdentifier: null,
        linearIssueId: "abcdefgh12345",
      }),
    ]);
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("shows an em-dash when there is no PR number", () => {
    renderTable([makeRun({ prNumber: null })]);
    expect(screen.getByText("—")).toBeDefined();
  });

  it("renders a Linear external link only when linearIssueUrl is present, and stops click propagation", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const { rerender } = renderTable(
      [makeRun({ linearIssueUrl: "https://linear.app/issue/1" })],
      onAction,
    );
    const link = screen.getByTitle("Open in Linear");
    expect(link.getAttribute("href")).toBe("https://linear.app/issue/1");

    // Clicking the Linear link must not bubble up / trigger any row action.
    await user.click(link);
    expect(onAction).not.toHaveBeenCalled();

    rerender(
      <MemoryRouter>
        <RunsTable runs={[makeRun({ linearIssueUrl: null })]} />
      </MemoryRouter>,
    );
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("shows Approve/Reject plan actions only for AwaitingPlanApproval state", () => {
    renderTable([makeRun({ state: "AwaitingPlanApproval" })]);
    expect(screen.getByTitle("Approve Plan")).toBeDefined();
    expect(screen.getByTitle("Reject Plan")).toBeDefined();
  });

  it("does not show plan approval actions for other states", () => {
    renderTable([makeRun({ state: "Implementing" })]);
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    expect(screen.queryByTitle("Reject Plan")).toBeNull();
  });

  it("shows the Approve & Complete action only for ReadyForHumanReview", () => {
    renderTable([makeRun({ state: "ReadyForHumanReview" })]);
    expect(screen.getByTitle("Approve & Complete")).toBeDefined();
  });

  it("shows the Pause action for active-category states", () => {
    renderTable([makeRun({ state: "Implementing" })]);
    expect(screen.getByTitle("Pause Run")).toBeDefined();
  });

  it("does not show the Pause action for non-active states", () => {
    renderTable([makeRun({ state: "Done" })]);
    expect(screen.queryByTitle("Pause Run")).toBeNull();
  });

  it("shows the Resume action for AIBlocked and HumanClarificationNeeded states", () => {
    const { rerender } = renderTable([makeRun({ state: "AIBlocked" })]);
    expect(screen.getByTitle("Resume Run")).toBeDefined();

    rerender(
      <MemoryRouter>
        <RunsTable runs={[makeRun({ state: "HumanClarificationNeeded" })]} />
      </MemoryRouter>,
    );
    expect(screen.getByTitle("Resume Run")).toBeDefined();
  });

  it("calls api.approvePlan and onAction when Approve Plan is clicked", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    renderTable([makeRun({ id: "run-5", state: "AwaitingPlanApproval" })], onAction);
    await user.click(screen.getByTitle("Approve Plan"));
    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-5");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("calls api.rejectPlan when Reject Plan is clicked", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    renderTable([makeRun({ id: "run-6", state: "AwaitingPlanApproval" })], onAction);
    await user.click(screen.getByTitle("Reject Plan"));
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-6");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("calls api.approveReview when Approve & Complete is clicked", async () => {
    const user = userEvent.setup();
    renderTable([makeRun({ id: "run-7", state: "ReadyForHumanReview" })]);
    await user.click(screen.getByTitle("Approve & Complete"));
    expect(mockApi.approveReview).toHaveBeenCalledWith("run-7");
  });

  it("calls api.pauseRun when Pause Run is clicked", async () => {
    const user = userEvent.setup();
    renderTable([makeRun({ id: "run-8", state: "Implementing" })]);
    await user.click(screen.getByTitle("Pause Run"));
    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-8");
  });

  it("calls api.resumeRun when Resume Run is clicked", async () => {
    const user = userEvent.setup();
    renderTable([makeRun({ id: "run-9", state: "AIBlocked" })]);
    await user.click(screen.getByTitle("Resume Run"));
    expect(mockApi.resumeRun).toHaveBeenCalledWith("run-9");
  });

  it("does not call onAction and swallows the error when the action rejects", async () => {
    mockApi.pauseRun.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    const onAction = vi.fn();
    renderTable([makeRun({ id: "run-10", state: "Implementing" })], onAction);
    await user.click(screen.getByTitle("Pause Run"));
    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-10");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("renders a link to the run detail page for each row", () => {
    renderTable([makeRun({ id: "run-11", linearIssueTitle: "Go to detail" })]);
    const link = screen.getByText("Go to detail").closest("a");
    expect(link?.getAttribute("href")).toBe("/runs/run-11");
  });
});
