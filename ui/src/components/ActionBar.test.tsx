import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/api/client.ts", () => ({
  api: {
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    reReviewPlan: vi.fn(),
    revisePlan: vi.fn(),
    approveReview: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
    retryStage: vi.fn(),
  },
}));

import { ActionBar } from "./ActionBar.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;
const RUN_ID = "run-1";

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(mockApi)) fn.mockResolvedValue(undefined);
  });

  it("renders nothing for a terminal state with no applicable actions", () => {
    const { container } = render(
      <ActionBar runId={RUN_ID} state="Done" onAction={vi.fn()} />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("shows Approve Plan and Reject Plan for AwaitingPlanApproval, plus re-review and revise", () => {
    render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Approve Plan/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Reject Plan/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Re-review Plan/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Revise Plan/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Answer Optional Questions/ })).toBeNull();
  });

  it("shows Answer Optional Questions only when hasOptionalQuestions is true, and calls onScrollToQuestions", async () => {
    const onScroll = vi.fn();
    const user = userEvent.setup();
    render(
      <ActionBar
        runId={RUN_ID}
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        onScrollToQuestions={onScroll}
        hasOptionalQuestions
      />,
    );
    await user.click(screen.getByRole("button", { name: /Answer Optional Questions/ }));
    expect(onScroll).toHaveBeenCalledTimes(1);
  });

  it("shows Answer Questions directly (no dialog) for HumanClarificationNeeded", async () => {
    const onScroll = vi.fn();
    const user = userEvent.setup();
    render(
      <ActionBar
        runId={RUN_ID}
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScroll}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Answer Questions" }));
    expect(onScroll).toHaveBeenCalledTimes(1);
    // HumanClarificationNeeded also offers a Resume action.
    expect(screen.getByRole("button", { name: /Resume/ })).toBeTruthy();
  });

  it("completes the Approve Plan flow: opens dialog, submits note, calls api and onAction", async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);
    await user.click(screen.getByRole("button", { name: /Approve Plan/ }));
    expect(screen.getByText("Approve Plan", { selector: "h3" })).toBeTruthy();
    const textarea = screen.getByPlaceholderText(/extra context/);
    await user.type(textarea, "watch out for X");
    await user.click(screen.getByRole("button", { name: "Approve & Start" }));
    await waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, "watch out for X"));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Approve Plan", { selector: "h3" })).toBeNull();
  });

  it("does not call onAction when the confirmed action rejects", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("network error"));
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);
    await user.click(screen.getByRole("button", { name: /Approve Plan/ }));
    await user.click(screen.getByRole("button", { name: "Approve & Start" }));
    await waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
    // Dialog still closes even though the action failed.
    expect(screen.queryByText("Approve Plan", { selector: "h3" })).toBeNull();
  });

  it("opens the custom Reject Plan dialog, toggles mode, and submits trimmed feedback", async () => {
    const onAction = vi.fn();
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);
    await user.click(screen.getByRole("button", { name: /^Reject Plan$/ }));
    expect(screen.getByText("Start fresh")).toBeTruthy();
    await user.click(screen.getByText("Start fresh"));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await user.type(textarea, "  needs more detail  ");
    const dialogButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await user.click(dialogButtons[dialogButtons.length - 1]);
    await waitFor(() =>
      expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, "needs more detail", "fresh"),
    );
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("submits undefined feedback for Reject Plan when the textarea is left blank", async () => {
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Reject Plan$/ }));
    const dialogButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await user.click(dialogButtons[dialogButtons.length - 1]);
    await waitFor(() =>
      expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate"),
    );
  });

  it("cancels the Reject Plan dialog without calling the api", async () => {
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /^Reject Plan$/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
    expect(screen.queryByText("Start fresh")).toBeNull();
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls api.approveReview with no note arg", async () => {
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    await user.click(screen.getByRole("button", { name: "Complete Run" }));
    await waitFor(() => expect(mockApi.approveReview).toHaveBeenCalledWith(RUN_ID));
  });

  it("shows Pause for an active-category state and calls api.pauseRun on confirm", async () => {
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Pause/ }));
    const pauseButtons = screen.getAllByRole("button", { name: "Pause" });
    await user.click(pauseButtons[pauseButtons.length - 1]);
    await waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith(RUN_ID));
  });

  it("shows Resume for AIBlocked and Failed states and calls api.resumeRun on confirm", async () => {
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: /Resume/ }));
    const resumeButtons = screen.getAllByRole("button", { name: "Resume" });
    await user.click(resumeButtons[resumeButtons.length - 1]);
    await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith(RUN_ID));
  });

  it("uses the state-specific retry label and calls api.retryStage on confirm", async () => {
    const user = userEvent.setup();
    render(<ActionBar runId={RUN_ID} state="Planning" onAction={vi.fn()} />);
    const retryButton = screen.getByRole("button", { name: "Retry Planning" });
    await user.click(retryButton);
    expect(screen.getByText("Retry Planning", { selector: "h3" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(mockApi.retryStage).toHaveBeenCalledWith(RUN_ID));
  });

  it("shows the retry button and the Pause button together for an active, retry-eligible state", () => {
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Retry Execution" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pause/ })).toBeTruthy();
  });
});
