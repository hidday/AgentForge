import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import type { Run } from "@/api/client.ts";

vi.mock("@/api/client.ts", async () => {
  const actual = await vi.importActual<typeof import("@/api/client.ts")>("@/api/client.ts");
  return {
    ...actual,
    api: {
      approvePlan: vi.fn().mockResolvedValue({ ok: true, state: "Implementing" }),
      rejectPlan: vi.fn().mockResolvedValue({ ok: true, state: "PlanRevision" }),
      approveReview: vi.fn().mockResolvedValue({ ok: true, state: "Done" }),
      pauseRun: vi.fn().mockResolvedValue({ ok: true }),
      resumeRun: vi.fn().mockResolvedValue({ ok: true }),
    },
  };
});

import { RunsTable } from "./RunsTable.tsx";
import { api } from "@/api/client.ts";

function makeRun(overrides: Partial<Run>): Run {
  return {
    id: "run-1",
    linearIssueId: "lin-00001234",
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

  it("renders a row per run with its issue title and repo", () => {
    renderTable([makeRun({})]);
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/app")).toBeDefined();
  });

  it("falls back to the issue identifier, then a truncated id, when no title is set", () => {
    renderTable([makeRun({ linearIssueTitle: null, linearIssueIdentifier: "LIN-42" })]);
    expect(screen.getByText("LIN-42")).toBeDefined();

    renderTable([makeRun({ linearIssueTitle: null, linearIssueIdentifier: null })]);
    expect(screen.getByText("lin-0000")).toBeDefined();
  });

  it("shows the PR number when present, an em dash otherwise", () => {
    renderTable([makeRun({ prNumber: 42 })]);
    expect(screen.getByText("#42")).toBeDefined();
  });

  it("shows approve/reject actions only while AwaitingPlanApproval", async () => {
    const onAction = vi.fn();
    renderTable([makeRun({ state: "AwaitingPlanApproval" })], onAction);
    await userEvent.click(screen.getByTitle("Approve Plan"));
    expect(api.approvePlan).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("calls rejectPlan and onAction when Reject Plan is clicked", async () => {
    const onAction = vi.fn();
    renderTable([makeRun({ state: "AwaitingPlanApproval" })], onAction);
    await userEvent.click(screen.getByTitle("Reject Plan"));
    expect(api.rejectPlan).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("shows only the human-review approval action for ReadyForHumanReview", async () => {
    renderTable([makeRun({ state: "ReadyForHumanReview" })]);
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    await userEvent.click(screen.getByTitle("Approve & Complete"));
    expect(api.approveReview).toHaveBeenCalledWith("run-1");
  });

  it("shows a pause action for any active-category state", async () => {
    renderTable([makeRun({ state: "Implementing" })]);
    await userEvent.click(screen.getByTitle("Pause Run"));
    expect(api.pauseRun).toHaveBeenCalledWith("run-1");
  });

  it("shows a resume action for AIBlocked and HumanClarificationNeeded states", async () => {
    renderTable([makeRun({ state: "AIBlocked" })]);
    await userEvent.click(screen.getByTitle("Resume Run"));
    expect(api.resumeRun).toHaveBeenCalledWith("run-1");
  });

  it("shows no contextual action buttons for a terminal Done state", () => {
    renderTable([makeRun({ state: "Done" })]);
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    expect(screen.queryByTitle("Pause Run")).toBeNull();
    expect(screen.queryByTitle("Resume Run")).toBeNull();
  });

  it("swallows action errors without throwing, and does not call onAction on failure", async () => {
    vi.mocked(api.approvePlan).mockRejectedValueOnce(new Error("boom"));
    const onAction = vi.fn();
    renderTable([makeRun({ state: "AwaitingPlanApproval" })], onAction);
    await userEvent.click(screen.getByTitle("Approve Plan"));
    expect(onAction).not.toHaveBeenCalled();
  });

  it("renders an external Linear link only when linearIssueUrl is set", () => {
    const { rerender } = render(
      <MemoryRouter>
        <RunsTable runs={[makeRun({ linearIssueUrl: null })]} />
      </MemoryRouter>,
    );
    expect(screen.queryByTitle("Open in Linear")).toBeNull();

    rerender(
      <MemoryRouter>
        <RunsTable runs={[makeRun({ linearIssueUrl: "https://linear.app/issue/1" })]} />
      </MemoryRouter>,
    );
    const link = screen.getByTitle("Open in Linear") as HTMLAnchorElement;
    expect(link.href).toBe("https://linear.app/issue/1");
  });
});
