import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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

import { ActionBar } from "./ActionBar.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const fn of Object.values(mockApi)) {
      fn.mockResolvedValue({ ok: true });
    }
  });

  it("renders nothing for a state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="r1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows approve, reject, re-review and revise actions when awaiting plan approval", () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByText("Approve Plan")).toBeDefined();
    expect(screen.getByText("Reject Plan")).toBeDefined();
    expect(screen.getByText("Re-review Plan")).toBeDefined();
    expect(screen.getByText("Revise Plan")).toBeDefined();
  });

  it("opens the confirm dialog and calls approvePlan on confirm, then calls onAction", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByText("Approve Plan"));
    expect(screen.getByText("Approve & Start")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));

    expect(mockApi.approvePlan).toHaveBeenCalledWith("r1", undefined);
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("passes optional notes through to the confirmed action", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Approve Plan"));
    const textarea = screen.getByPlaceholderText(/extra context/);
    await userEvent.type(textarea, "watch the rate limiter");
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));
    expect(mockApi.approvePlan).toHaveBeenCalledWith("r1", "watch the rate limiter");
  });

  it("does not call onAction when the confirmed action rejects", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("fail"));
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByText("Approve Plan"));
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));
    expect(onAction).not.toHaveBeenCalled();
  });

  it("closes the confirm dialog on cancel without calling the action", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Approve Plan"));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
    expect(screen.queryByText("Approve & Start")).toBeNull();
  });

  it("opens the custom reject dialog, defaults to iterate mode, and submits with feedback", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    expect(screen.getByText("This will reject the current plan and send it back for re-planning.")).toBeDefined();

    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "needs more detail");
    const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]!);

    expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", "needs more detail", "iterate");
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("stays in iterate mode when the 'Revise plan' tab is clicked explicitly", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    await userEvent.click(screen.getByText("Revise plan"));
    const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]!);
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", undefined, "iterate");
  });

  it("switches to fresh mode when the 'Start fresh' tab is clicked", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    await userEvent.click(screen.getByText("Start fresh"));
    const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]!);
    expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", undefined, "fresh");
  });

  it("cancels the reject dialog and clears its state without calling the API", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Reject Plan"));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "some text");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText(/describe what should change/)).toBeNull();
  });

  it("shows an approve-and-complete action for ready-for-human-review state", async () => {
    render(<ActionBar runId="r1" state="ReadyForHumanReview" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Approve & Complete"));
    await userEvent.click(screen.getByRole("button", { name: "Complete Run" }));
    expect(mockApi.approveReview).toHaveBeenCalledWith("r1");
  });

  it("shows a pause action for an active state", async () => {
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Pause"));
    const buttons = screen.getAllByRole("button", { name: "Pause" });
    await userEvent.click(buttons[buttons.length - 1]!);
    expect(mockApi.pauseRun).toHaveBeenCalledWith("r1");
  });

  it("shows a resume action for a blocked state", async () => {
    render(<ActionBar runId="r1" state="AIBlocked" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Resume"));
    const buttons = screen.getAllByRole("button", { name: "Resume" });
    await userEvent.click(buttons[buttons.length - 1]!);
    expect(mockApi.resumeRun).toHaveBeenCalledWith("r1");
  });

  it("shows a retry action with a state-specific label and calls retryStage", async () => {
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Retry Execution"));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockApi.retryStage).toHaveBeenCalledWith("r1");
  });

  it("falls back to a generic retry label for a retryable state with no specific label", () => {
    render(<ActionBar runId="r1" state="Todo" onAction={vi.fn()} />);
    expect(screen.getByText("Start Run")).toBeDefined();
  });

  it("shows the Answer Questions button and calls onScrollToQuestions when clicked", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="r1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );
    await userEvent.click(screen.getByText("Answer Questions"));
    expect(onScrollToQuestions).toHaveBeenCalledTimes(1);
  });

  it("shows the optional-questions button only when hasOptionalQuestions is true", () => {
    const { rerender } = render(
      <ActionBar
        runId="r1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={false}
      />,
    );
    expect(screen.queryByText("Answer Optional Questions")).toBeNull();

    rerender(
      <ActionBar
        runId="r1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={true}
      />,
    );
    expect(screen.getByText("Answer Optional Questions")).toBeDefined();
  });

  it("opens the re-review dialog with its notes placeholder and calls reReviewPlan", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Re-review Plan"));
    expect(screen.getByText("Re-review")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Re-review" }));
    expect(mockApi.reReviewPlan).toHaveBeenCalledWith("r1", undefined);
  });

  it("opens the revise-plan dialog and calls revisePlan", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByText("Revise Plan"));
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));
    expect(mockApi.revisePlan).toHaveBeenCalledWith("r1", undefined);
  });
});
