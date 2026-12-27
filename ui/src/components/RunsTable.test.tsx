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
    linearIssueId: "issue-12345678",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: "https://linear.app/team/issue/ENG-1",
    repo: "acme/widgets",
    branchName: null,
    prNumber: 42,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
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

function renderWithRouter(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

describe("RunsTable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.approvePlan.mockResolvedValue({});
    mockApi.rejectPlan.mockResolvedValue({});
    mockApi.approveReview.mockResolvedValue({});
    mockApi.pauseRun.mockResolvedValue({});
    mockApi.resumeRun.mockResolvedValue({});
  });

  it("shows the empty state when there are no runs", () => {
    renderWithRouter(<RunsTable runs={[]} />);
    expect(screen.getByText("No runs found")).toBeDefined();
  });

  it("renders issue title, repo, PR number, and Linear link for a run", () => {
    renderWithRouter(<RunsTable runs={[makeRun()]} />);

    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/widgets")).toBeDefined();
    expect(screen.getByText("#42")).toBeDefined();
    expect(screen.getByTitle("Open in Linear")).toBeDefined();
  });

  it("clicking the Linear external link does not throw and points at the issue URL", async () => {
    const user = userEvent.setup();
    renderWithRouter(<RunsTable runs={[makeRun()]} />);

    const link = screen.getByTitle("Open in Linear");
    expect(link.getAttribute("href")).toBe("https://linear.app/team/issue/ENG-1");

    await user.click(link);
  });

  it("falls back to identifier then to a truncated id when title/identifier are missing", () => {
    const { rerender } = renderWithRouter(
      <RunsTable runs={[makeRun({ linearIssueTitle: null })]} />,
    );
    expect(screen.getByText("ENG-1")).toBeDefined();

    rerender(
      <MemoryRouter>
        <RunsTable
          runs={[
            makeRun({
              linearIssueTitle: null,
              linearIssueIdentifier: null,
              linearIssueId: "abcdefgh12345",
            }),
          ]}
        />
      </MemoryRouter>,
    );
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("renders a dash when there is no PR number", () => {
    renderWithRouter(<RunsTable runs={[makeRun({ prNumber: null })]} />);
    expect(screen.getByText("—")).toBeDefined();
  });

  it("does not render the Linear external link when linearIssueUrl is missing", () => {
    renderWithRouter(<RunsTable runs={[makeRun({ linearIssueUrl: null })]} />);
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("shows Approve/Reject actions for AwaitingPlanApproval and calls the api on click", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    renderWithRouter(
      <RunsTable
        runs={[makeRun({ state: "AwaitingPlanApproval" })]}
        onAction={onAction}
      />,
    );

    const approveBtn = screen.getByTitle("Approve Plan");
    const rejectBtn = screen.getByTitle("Reject Plan");
    expect(approveBtn).toBeDefined();
    expect(rejectBtn).toBeDefined();

    await user.click(approveBtn);
    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledTimes(1);

    await user.click(rejectBtn);
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledTimes(2);
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls approveReview", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    renderWithRouter(
      <RunsTable
        runs={[makeRun({ state: "ReadyForHumanReview" })]}
        onAction={onAction}
      />,
    );

    const btn = screen.getByTitle("Approve & Complete");
    await user.click(btn);
    expect(mockApi.approveReview).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("shows Pause for active-category states and calls pauseRun", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    renderWithRouter(
      <RunsTable runs={[makeRun({ state: "Implementing" })]} onAction={onAction} />,
    );

    const btn = screen.getByTitle("Pause Run");
    await user.click(btn);
    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("shows Resume for AIBlocked/HumanClarificationNeeded and calls resumeRun", async () => {
    const user = userEvent.setup();
    renderWithRouter(<RunsTable runs={[makeRun({ state: "AIBlocked" })]} />);

    const btn = screen.getByTitle("Resume Run");
    await user.click(btn);
    expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1");
  });

  it("shows no action buttons for a terminal Done state", () => {
    renderWithRouter(<RunsTable runs={[makeRun({ state: "Done" })]} />);

    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    expect(screen.queryByTitle("Reject Plan")).toBeNull();
    expect(screen.queryByTitle("Approve & Complete")).toBeNull();
    expect(screen.queryByTitle("Pause Run")).toBeNull();
    expect(screen.queryByTitle("Resume Run")).toBeNull();
  });

  it("does not call onAction when it is not provided and swallows rejection errors", async () => {
    const user = userEvent.setup();
    mockApi.approvePlan.mockRejectedValue(new Error("boom"));
    renderWithRouter(
      <RunsTable runs={[makeRun({ state: "AwaitingPlanApproval" })]} />,
    );

    await user.click(screen.getByTitle("Approve Plan"));
    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1");
  });
});
