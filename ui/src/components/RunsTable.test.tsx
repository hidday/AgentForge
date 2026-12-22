import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { RunsTable } from "./RunsTable.tsx";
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

import { api } from "@/api/client.ts";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "lin-issue-id-12345",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: null,
    linearIssueTitle: "Add auth middleware",
    linearIssueUrl: null,
    repo: "acme/api",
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
    createdAt: new Date().toISOString(),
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

  it("renders an empty state when there are no runs", () => {
    renderTable([]);
    expect(screen.getByText("No runs found")).toBeDefined();
  });

  it("renders a row per run with title, repo, and PR columns", () => {
    renderTable([makeRun({ prNumber: 42 })]);
    expect(screen.getByText("Add auth middleware")).toBeDefined();
    expect(screen.getByText("acme/api")).toBeDefined();
    expect(screen.getByText("#42")).toBeDefined();
  });

  it("shows an em dash when there is no PR number", () => {
    renderTable([makeRun({ prNumber: null })]);
    expect(screen.getByText("—")).toBeDefined();
  });

  it("falls back to the issue identifier, then the truncated issue id, when no title is set", () => {
    renderTable([
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: "LIN-7" }),
    ]);
    expect(screen.getByText("LIN-7")).toBeDefined();

    renderTable([
      makeRun({
        linearIssueTitle: null,
        linearIssueIdentifier: null,
        linearIssueId: "abcdefgh12345",
      }),
    ]);
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("renders an external Linear link only when linearIssueUrl is set", () => {
    const { container } = renderTable([
      makeRun({ linearIssueUrl: "https://linear.app/team/issue/LIN-1" }),
    ]);
    const link = container.querySelector('a[href="https://linear.app/team/issue/LIN-1"]');
    expect(link).not.toBeNull();
  });

  it("shows approve/reject plan actions for AwaitingPlanApproval and calls the API", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    mockApi.approvePlan!.mockResolvedValue({});

    renderTable([makeRun({ state: "AwaitingPlanApproval" })], onAction);

    const approveBtn = screen.getByTitle("Approve Plan");
    await user.click(approveBtn);

    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("swallows a rejected API call without calling onAction", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    mockApi.rejectPlan!.mockRejectedValue(new Error("boom"));

    renderTable([makeRun({ state: "AwaitingPlanApproval" })], onAction);

    const rejectBtn = screen.getByTitle("Reject Plan");
    await user.click(rejectBtn);

    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("shows the approve & complete action for ReadyForHumanReview", async () => {
    const user = userEvent.setup();
    mockApi.approveReview!.mockResolvedValue({});
    renderTable([makeRun({ state: "ReadyForHumanReview" })]);

    await user.click(screen.getByTitle("Approve & Complete"));
    expect(mockApi.approveReview).toHaveBeenCalledWith("run-1");
  });

  it("shows a pause action for an active-category state", async () => {
    const user = userEvent.setup();
    mockApi.pauseRun!.mockResolvedValue({});
    renderTable([makeRun({ state: "Implementing" })]);

    await user.click(screen.getByTitle("Pause Run"));
    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1");
  });

  it("shows a resume action for AIBlocked and HumanClarificationNeeded", async () => {
    const user = userEvent.setup();
    mockApi.resumeRun!.mockResolvedValue({});
    renderTable([makeRun({ state: "AIBlocked" })]);

    await user.click(screen.getByTitle("Resume Run"));
    expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1");
  });

  it("shows no action buttons for a plain idle state like Todo", () => {
    renderTable([makeRun({ state: "Todo" })]);
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    expect(screen.queryByTitle("Pause Run")).toBeNull();
    expect(screen.queryByTitle("Resume Run")).toBeNull();
    expect(screen.queryByTitle("Approve & Complete")).toBeNull();
  });
});
