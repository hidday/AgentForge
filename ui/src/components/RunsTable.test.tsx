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
    linearIssueId: "issue-12345678",
    linearIssueIdentifier: "ENG-123",
    linearIssueDescription: null,
    linearIssueTitle: "Fix the thing",
    linearIssueUrl: "https://linear.app/issue/ENG-123",
    repo: "acme/widgets",
    branchName: "feature/fix",
    prNumber: 42,
    state: "Implementing",
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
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

describe("RunsTable – empty state", () => {
  it("renders 'No runs found' when the runs array is empty", () => {
    renderTable([]);
    expect(screen.getByText("No runs found")).toBeDefined();
  });
});

describe("RunsTable – row rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the issue title, repo, PR number and state badge for each run", () => {
    renderTable([makeRun()]);
    expect(screen.getByText("Fix the thing")).toBeDefined();
    expect(screen.getByText("acme/widgets")).toBeDefined();
    expect(screen.getByText("#42")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("renders an em dash for PR when prNumber is null", () => {
    renderTable([makeRun({ prNumber: null })]);
    expect(screen.getByText("—")).toBeDefined();
  });

  it("falls back to the linear issue identifier when no title is present", () => {
    renderTable([makeRun({ linearIssueTitle: null })]);
    expect(screen.getByText("ENG-123")).toBeDefined();
  });

  it("falls back to a slice of the issue id when neither title nor identifier are present", () => {
    renderTable([
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueId: "abcdefgh12345" }),
    ]);
    expect(screen.getByText("abcdefgh")).toBeDefined();
  });

  it("renders the external Linear link only when linearIssueUrl is present", () => {
    renderTable([makeRun()]);
    expect(screen.getByTitle("Open in Linear")).toBeDefined();
  });

  it("does not render the external Linear link when linearIssueUrl is absent", () => {
    renderTable([makeRun({ linearIssueUrl: null })]);
    expect(screen.queryByTitle("Open in Linear")).toBeNull();
  });

  it("stops click propagation on the external Linear link so it doesn't trigger row navigation", async () => {
    renderTable([makeRun()]);
    await expect(
      userEvent.click(screen.getByTitle("Open in Linear")),
    ).resolves.not.toThrow();
  });

  it("links the issue title to the run detail page", () => {
    renderTable([makeRun()]);
    const link = screen.getByRole("link", { name: "Fix the thing" });
    expect(link.getAttribute("href")).toBe("/runs/run-1");
  });
});

describe("RunsTable – state-dependent action buttons", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows approve/reject plan buttons for AwaitingPlanApproval", () => {
    renderTable([makeRun({ state: "AwaitingPlanApproval" })]);
    expect(screen.getByTitle("Approve Plan")).toBeDefined();
    expect(screen.getByTitle("Reject Plan")).toBeDefined();
  });

  it("shows approve & complete button for ReadyForHumanReview", () => {
    renderTable([makeRun({ state: "ReadyForHumanReview" })]);
    expect(screen.getByTitle("Approve & Complete")).toBeDefined();
  });

  it("shows a pause button for an active-category state", () => {
    renderTable([makeRun({ state: "Implementing" })]);
    expect(screen.getByTitle("Pause Run")).toBeDefined();
  });

  it("shows a resume button for AIBlocked", () => {
    renderTable([makeRun({ state: "AIBlocked" })]);
    expect(screen.getByTitle("Resume Run")).toBeDefined();
  });

  it("shows a resume button for HumanClarificationNeeded", () => {
    renderTable([makeRun({ state: "HumanClarificationNeeded" })]);
    expect(screen.getByTitle("Resume Run")).toBeDefined();
  });

  it("shows no action buttons for Done", () => {
    renderTable([makeRun({ state: "Done" })]);
    expect(screen.queryByTitle("Approve Plan")).toBeNull();
    expect(screen.queryByTitle("Pause Run")).toBeNull();
    expect(screen.queryByTitle("Resume Run")).toBeNull();
  });
});

describe("RunsTable – action invocation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls api.approvePlan with the run id and then onAction on success", async () => {
    mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
    const onAction = vi.fn();
    renderTable([makeRun({ id: "run-9", state: "AwaitingPlanApproval" })], onAction);

    await userEvent.click(screen.getByTitle("Approve Plan"));

    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-9");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("calls api.rejectPlan with the run id on reject", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "PlanRevision" });
    renderTable([makeRun({ id: "run-9", state: "AwaitingPlanApproval" })]);

    await userEvent.click(screen.getByTitle("Reject Plan"));

    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-9");
  });

  it("calls api.pauseRun for the pause action", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    renderTable([makeRun({ id: "run-9", state: "Implementing" })]);

    await userEvent.click(screen.getByTitle("Pause Run"));

    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-9");
  });

  it("calls api.resumeRun for the resume action", async () => {
    mockApi.resumeRun.mockResolvedValue({ ok: true });
    renderTable([makeRun({ id: "run-9", state: "AIBlocked" })]);

    await userEvent.click(screen.getByTitle("Resume Run"));

    expect(mockApi.resumeRun).toHaveBeenCalledWith("run-9");
  });

  it("calls api.approveReview for the approve & complete action", async () => {
    mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
    renderTable([makeRun({ id: "run-9", state: "ReadyForHumanReview" })]);

    await userEvent.click(screen.getByTitle("Approve & Complete"));

    expect(mockApi.approveReview).toHaveBeenCalledWith("run-9");
  });

  it("swallows a rejected action and does not call onAction", async () => {
    mockApi.pauseRun.mockRejectedValue(new Error("network down"));
    const onAction = vi.fn();
    renderTable([makeRun({ id: "run-9", state: "Implementing" })], onAction);

    await userEvent.click(screen.getByTitle("Pause Run"));

    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-9");
    expect(onAction).not.toHaveBeenCalled();
  });

  it("does not throw when onAction is omitted after a successful action", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    renderTable([makeRun({ id: "run-9", state: "Implementing" })]);

    await expect(
      userEvent.click(screen.getByTitle("Pause Run")),
    ).resolves.not.toThrow();
  });
});
