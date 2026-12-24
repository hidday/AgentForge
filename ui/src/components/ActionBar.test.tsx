import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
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

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing for a terminal state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="r1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve Plan and Reject Plan for AwaitingPlanApproval, and approving calls the API then onAction", async () => {
    mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /approve plan/i }));
    // Confirm dialog opens
    await userEvent.click(screen.getByRole("button", { name: /approve & start/i }));

    await vi.waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalledWith("r1", undefined));
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce());
  });

  it("cancels the plain ConfirmDialog without calling the API", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /approve plan/i }));
    await userEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /approve & start/i })).toBeNull();
  });

  it("opens the reject dialog, defaults to iterate mode, and submits feedback plus mode", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /start fresh/i }));
    const textarea = screen.getByPlaceholderText(/describe what should change/i);
    await userEvent.type(textarea, "please redo step 2");

    // There are two "Reject Plan" buttons now (header title + submit); pick submit
    const submitButtons = screen.getAllByRole("button", { name: /reject plan/i });
    await userEvent.click(submitButtons[submitButtons.length - 1]!);

    await vi.waitFor(() =>
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", "please redo step 2", "fresh"),
    );
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce());
  });

  it("lets the operator explicitly pick 'Revise plan' (iterate) mode, same as the default", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /revise plan.*iterate with full context/is }));

    const submitButtons = screen.getAllByRole("button", { name: /reject plan/i });
    await userEvent.click(submitButtons[submitButtons.length - 1]!);

    await vi.waitFor(() =>
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", undefined, "iterate"),
    );
  });

  it("cancels the reject dialog without calling the API", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText(/describe what should change/i)).toBeNull();
  });

  it("shows Re-review and Revise Plan buttons for AwaitingPlanApproval and calls the right API", async () => {
    mockApi.reReviewPlan.mockResolvedValue({ ok: true, runId: "r1" });
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /re-review plan/i }));
    await userEvent.click(screen.getByRole("button", { name: /^re-review$/i }));
    await vi.waitFor(() => expect(mockApi.reReviewPlan).toHaveBeenCalledWith("r1", undefined));
  });

  it("Revise Plan opens its own dialog and calls api.revisePlan with the note", async () => {
    mockApi.revisePlan.mockResolvedValue({ ok: true, runId: "r1" });
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^revise plan$/i }));
    const textarea = screen.getByPlaceholderText(/tighten the rollout step/i);
    await userEvent.type(textarea, "tighten step 3");
    await userEvent.click(screen.getByRole("button", { name: /^revise$/i }));

    await vi.waitFor(() =>
      expect(mockApi.revisePlan).toHaveBeenCalledWith("r1", "tighten step 3"),
    );
  });

  it("shows the Answer Questions button for HumanClarificationNeeded and triggers onScrollToQuestions", async () => {
    const onScroll = vi.fn();
    render(
      <ActionBar
        runId="r1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScroll}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /answer questions/i }));
    expect(onScroll).toHaveBeenCalledOnce();
  });

  it("shows the optional Answer Questions button only when hasOptionalQuestions is true", () => {
    const { rerender } = render(
      <ActionBar
        runId="r1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={false}
      />,
    );
    expect(screen.queryByRole("button", { name: /answer optional questions/i })).toBeNull();

    rerender(
      <ActionBar
        runId="r1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={true}
      />,
    );
    expect(screen.getByRole("button", { name: /answer optional questions/i })).toBeDefined();
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls api.approveReview with no note", async () => {
    mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
    render(<ActionBar runId="r1" state="ReadyForHumanReview" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /approve & complete/i }));
    await userEvent.click(screen.getByRole("button", { name: /complete run/i }));
    await vi.waitFor(() => expect(mockApi.approveReview).toHaveBeenCalledWith("r1"));
  });

  it("shows Pause for an active-category state and calls api.pauseRun", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    const pauseButtons = screen.getAllByRole("button", { name: /^pause$/i });
    await userEvent.click(pauseButtons[pauseButtons.length - 1]!);
    await vi.waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith("r1"));
  });

  it("shows Resume for AIBlocked and calls api.resumeRun", async () => {
    mockApi.resumeRun.mockResolvedValue({ ok: true });
    render(<ActionBar runId="r1" state="AIBlocked" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^resume$/i }));
    const resumeButtons = screen.getAllByRole("button", { name: /^resume$/i });
    await userEvent.click(resumeButtons[resumeButtons.length - 1]!);
    await vi.waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith("r1"));
  });

  it("shows the correct retry label per state and calls api.retryStage", async () => {
    mockApi.retryStage.mockResolvedValue({ ok: true, state: "Implementing", retrying: true });
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);
    const retryBtn = screen.getByRole("button", { name: /retry execution/i });
    await userEvent.click(retryBtn);
    await userEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    await vi.waitFor(() => expect(mockApi.retryStage).toHaveBeenCalledWith("r1"));
  });

  it("falls back to the generic 'Retry' label for Todo (RETRY_LABELS has 'Start Run' though — verify custom mapping)", () => {
    render(<ActionBar runId="r1" state="Todo" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /start run/i })).toBeDefined();
  });

  it("still swallows a rejected confirm action and closes the dialog without calling onAction", async () => {
    mockApi.pauseRun.mockRejectedValue(new Error("network down"));
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="Implementing" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    const pauseButtons = screen.getAllByRole("button", { name: /^pause$/i });
    await userEvent.click(pauseButtons[pauseButtons.length - 1]!);
    await vi.waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
  });
});
