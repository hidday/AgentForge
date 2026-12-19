import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ActionBar } from "./ActionBar.tsx";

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

import { api } from "@/api/client.ts";

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

const RUN_ID = "run-1";

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(mockApi)) {
      mockApi[key].mockResolvedValue({ ok: true });
    }
  });

  it("renders nothing for a state with no applicable actions", () => {
    const { container } = render(
      <ActionBar runId={RUN_ID} state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders Approve Plan and Reject Plan buttons in AwaitingPlanApproval", () => {
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: /Approve Plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Reject Plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Re-review Plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Revise Plan/i })).toBeDefined();
  });

  it("opens the confirm dialog and calls api.approvePlan with the typed note on confirm", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /Approve Plan/i }));
    expect(screen.getByText("Approve & Start")).toBeDefined();

    const textarea = screen.getByPlaceholderText(/extra context, edge cases/i);
    await user.type(textarea, "Watch for null refs");

    await user.click(screen.getByRole("button", { name: /Approve & Start/i }));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, "Watch for null refs");
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("cancels the confirm dialog without calling the action", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /Approve Plan/i }));
    await user.click(screen.getByRole("button", { name: /Cancel/i }));

    expect(screen.queryByText("Approve & Start")).toBeNull();
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("opens the reject dialog, defaults to iterate mode, and submits with feedback text", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    expect(screen.getByText("This will reject the current plan and send it back for re-planning.")).toBeDefined();

    const textarea = screen.getByPlaceholderText(/describe what should change/i);
    await user.type(textarea, "Needs more detail");

    const confirmBtn = screen.getAllByRole("button", { name: /^Reject Plan$/i })[1];
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, "Needs more detail", "iterate");
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("switches reject mode to 'fresh' and submits with that mode", async () => {
    const user = userEvent.setup();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    await user.click(screen.getByText("Start fresh"));
    // Switching back to "Revise plan" exercises the iterate-mode click handler.
    await user.click(screen.getByText("Revise plan"));
    await user.click(screen.getByText("Start fresh"));

    const confirmBtn = screen.getAllByRole("button", { name: /^Reject Plan$/i })[1];
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "fresh");
    });
  });

  it("passes undefined context to rejectPlan when feedback is left blank", async () => {
    const user = userEvent.setup();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    const confirmBtn = screen.getAllByRole("button", { name: /^Reject Plan$/i })[1];
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate");
    });
  });

  it("closes the reject dialog on cancel and resets its state", async () => {
    const user = userEvent.setup();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    const textarea = screen.getByPlaceholderText(/describe what should change/i);
    await user.type(textarea, "Draft feedback");

    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.queryByPlaceholderText(/describe what should change/i)).toBeNull();
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
  });

  it("triggers onScrollToQuestions when Answer Questions is clicked in HumanClarificationNeeded", async () => {
    const user = userEvent.setup();
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId={RUN_ID}
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Answer Questions/i }));
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  it("also shows Resume button in HumanClarificationNeeded state", () => {
    render(
      <ActionBar runId={RUN_ID} state="HumanClarificationNeeded" onAction={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: /Resume/i })).toBeDefined();
  });

  it("shows Answer Optional Questions button when hasOptionalQuestions is true in AwaitingPlanApproval", async () => {
    const user = userEvent.setup();
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId={RUN_ID}
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
        hasOptionalQuestions={true}
      />,
    );

    const btn = screen.getByRole("button", { name: /Answer Optional Questions/i });
    await user.click(btn);
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  it("does not show Answer Optional Questions button when hasOptionalQuestions is false", () => {
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: /Answer Optional Questions/i })).toBeNull();
  });

  it("opens the re-review dialog and calls api.reReviewPlan on confirm", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /Re-review Plan/i }));
    expect(screen.getByText("Re-review Plan", { selector: "h3" })).toBeDefined();

    await user.click(screen.getByRole("button", { name: /^Re-review$/i }));

    await waitFor(() => {
      expect(mockApi.reReviewPlan).toHaveBeenCalledWith(RUN_ID, undefined);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("opens the revise plan dialog and calls api.revisePlan with a note on confirm", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /^Revise Plan$/i }));
    const textarea = screen.getByPlaceholderText(/tighten the rollout step/i);
    await user.type(textarea, "Expand test coverage");

    await user.click(screen.getByRole("button", { name: /^Revise$/i }));

    await waitFor(() => {
      expect(mockApi.revisePlan).toHaveBeenCalledWith(RUN_ID, "Expand test coverage");
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows Approve & Complete button in ReadyForHumanReview and calls api.approveReview", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /Approve & Complete/i }));
    await user.click(screen.getByRole("button", { name: /Complete Run/i }));

    await waitFor(() => {
      expect(mockApi.approveReview).toHaveBeenCalledWith(RUN_ID);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows Pause button for active-category states and calls api.pauseRun", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

    await user.click(screen.getByRole("button", { name: /^Pause$/i }));
    // Two "Pause" buttons now exist: the trigger and the dialog's confirm button.
    const pauseButtons = screen.getAllByRole("button", { name: /^Pause$/i });
    await user.click(pauseButtons[pauseButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.pauseRun).toHaveBeenCalledWith(RUN_ID);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows Resume button and calls api.resumeRun for AIBlocked state", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={onAction} />);

    await user.click(screen.getByRole("button", { name: /^Resume$/i }));
    const resumeButtons = screen.getAllByRole("button", { name: /^Resume$/i });
    await user.click(resumeButtons[resumeButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.resumeRun).toHaveBeenCalledWith(RUN_ID);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows Resume button for Failed state", () => {
    render(<ActionBar runId={RUN_ID} state="Failed" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /^Resume$/i })).toBeDefined();
  });

  it("shows the correct retry label and calls api.retryStage for a known retry state", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

    const retryBtn = screen.getByRole("button", { name: /Retry Execution/i });
    await user.click(retryBtn);

    expect(screen.getByText(/Re-run the current stage \(Implementing\)/)).toBeDefined();

    await user.click(screen.getByRole("button", { name: /^Retry$/i }));

    await waitFor(() => {
      expect(mockApi.retryStage).toHaveBeenCalledWith(RUN_ID);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows 'Start Run' label for the Todo retry state", () => {
    render(<ActionBar runId={RUN_ID} state="Todo" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Start Run/i })).toBeDefined();
  });

  it("does not show a Retry button for a state outside RETRY_LABELS", () => {
    // AIBlocked is not a retry-label state and not "active" category, so only Resume shows.
    render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Retry/i })).toBeNull();
  });

  it("does not throw and dialog action resolves when confirm action rejects (handled by client)", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("Server error"));
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /Approve Plan/i }));
    await user.click(screen.getByRole("button", { name: /Approve & Start/i }));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalled();
    });
    // Dialog closes regardless of success/failure; onAction is not called on error
    expect(screen.queryByText("Approve & Start")).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("does not call onAction when rejectPlan rejects, but still closes the dialog", async () => {
    mockApi.rejectPlan.mockRejectedValue(new Error("Network error"));
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    const confirmBtn = screen.getAllByRole("button", { name: /^Reject Plan$/i })[1];
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalled();
    });
    expect(screen.queryByPlaceholderText(/describe what should change/i)).toBeNull();
    expect(onAction).not.toHaveBeenCalled();
  });

  it("closes the reject dialog overlay when clicking the backdrop", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );

    await user.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    const backdrop = container.querySelector(".absolute.inset-0.bg-black\\/60") as HTMLElement;
    await user.click(backdrop);

    expect(screen.queryByPlaceholderText(/describe what should change/i)).toBeNull();
  });
});
