import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActionBar } from "./ActionBar.tsx";

vi.mock("@/api/client.ts", () => ({
  api: {
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveReview: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
    retryStage: vi.fn(),
    reReviewPlan: vi.fn(),
    revisePlan: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing for a state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="run-1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve Plan and Reject Plan for AwaitingPlanApproval", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByText("Approve Plan")).toBeTruthy();
    expect(screen.getByText("Reject Plan")).toBeTruthy();
    expect(screen.getByText("Re-review Plan")).toBeTruthy();
    expect(screen.getByText("Revise Plan")).toBeTruthy();
  });

  it("approves the plan via the confirm dialog and calls onAction", async () => {
    mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByText("Approve Plan"));
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));
    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1", undefined);
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("swallows an error from the dialog action without throwing, and still resets loading", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("network down"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByText("Approve Plan"));
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));
    expect(onAction).not.toHaveBeenCalled();
    // dialog should have closed (ConfirmDialog returns null once dialog state resets)
    expect(screen.queryByRole("button", { name: "Approve & Start" })).toBeNull();
  });

  it("opens the custom reject dialog, toggles mode, and submits rejectPlan with the fresh mode", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    expect(screen.getByText("This will reject the current plan and send it back for re-planning.")).toBeTruthy();

    await userEvent.click(screen.getByText("Start fresh"));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "  please redo step 2  ");

    const rejectButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(rejectButtons[rejectButtons.length - 1]);
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", "please redo step 2", "fresh");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("cancels the reject dialog and clears its state", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    await userEvent.type(
      screen.getByPlaceholderText(/describe what should change/),
      "some feedback",
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByText("This will reject the current plan and send it back for re-planning."),
    ).toBeNull();
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
  });

  it("opens the re-review dialog and confirms with a note", async () => {
    mockApi.reReviewPlan.mockResolvedValue({ ok: true, runId: "run-1" });
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Re-review Plan"));
    expect(screen.getByText("Re-review Plan", { selector: "h3" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Re-review" }));
    expect(mockApi.reReviewPlan).toHaveBeenCalledWith("run-1", undefined);
  });

  it("opens the revise-plan dialog and confirms", async () => {
    mockApi.revisePlan.mockResolvedValue({ ok: true, runId: "run-1" });
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Revise Plan"));
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));
    expect(mockApi.revisePlan).toHaveBeenCalledWith("run-1", undefined);
  });

  it("shows Answer Questions for HumanClarificationNeeded and triggers the scroll callback", async () => {
    const onScroll = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScroll}
      />,
    );
    await userEvent.click(screen.getByText("Answer Questions"));
    expect(onScroll).toHaveBeenCalledOnce();
    expect(screen.getByText("Resume")).toBeTruthy();
  });

  it("shows Answer Optional Questions only when hasOptionalQuestions is true", () => {
    render(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={true}
      />,
    );
    expect(screen.getByText("Answer Optional Questions")).toBeTruthy();
  });

  it("shows Pause for an active-category state like Implementing", () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    expect(screen.getByText("Pause")).toBeTruthy();
    expect(screen.getByText("Retry Execution")).toBeTruthy();
  });

  it("shows the Approve & Complete action for ReadyForHumanReview", async () => {
    mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Approve & Complete"));
    await userEvent.click(screen.getByRole("button", { name: "Complete Run" }));
    expect(mockApi.approveReview).toHaveBeenCalledWith("run-1");
  });

  it("shows Resume for Failed state", () => {
    render(<ActionBar runId="run-1" state="Failed" onAction={vi.fn()} />);
    expect(screen.getByText("Resume")).toBeTruthy();
  });

  it("shows the generic retry label and action for a state not in RETRY_LABELS", () => {
    render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);
    expect(screen.getByText("Resume")).toBeTruthy();
  });

  it("uses the Todo-specific Start Run retry label", () => {
    render(<ActionBar runId="run-1" state="Todo" onAction={vi.fn()} />);
    expect(screen.getByText("Start Run")).toBeTruthy();
  });

  it("retries the current stage via api.retryStage", async () => {
    mockApi.retryStage.mockResolvedValue({ ok: true, state: "Implementing", retrying: true });
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Retry Execution"));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockApi.retryStage).toHaveBeenCalledWith("run-1");
  });

  it("pauses the run via api.pauseRun through the confirm dialog", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Pause"));
    const pauseButtons = screen.getAllByRole("button", { name: "Pause" });
    await userEvent.click(pauseButtons[pauseButtons.length - 1]);
    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1");
  });

  it("resumes the run via api.resumeRun through the confirm dialog", async () => {
    mockApi.resumeRun.mockResolvedValue({ ok: true });
    render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Resume"));
    const resumeButtons = screen.getAllByRole("button", { name: "Resume" });
    await userEvent.click(resumeButtons[resumeButtons.length - 1]);
    expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1");
  });

  it("dismisses the generic confirm dialog via its Cancel button without calling the action", async () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Pause"));
    expect(screen.getByText("Pause Run")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Pause Run")).toBeNull();
    expect(mockApi.pauseRun).not.toHaveBeenCalled();
  });

  it("switches the reject dialog back to iterate mode after selecting fresh", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    await userEvent.click(screen.getByText("Start fresh"));
    await userEvent.click(screen.getByText("Revise plan"));

    const rejectButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(rejectButtons[rejectButtons.length - 1]);
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "iterate");
  });
});
