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

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(mockApi)) {
      mockApi[key].mockResolvedValue({ ok: true });
    }
  });

  it("renders nothing for a state with no applicable actions", () => {
    const { container } = render(<ActionBar runId="run-1" state="Done" onAction={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve Plan and Reject Plan for AwaitingPlanApproval", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /approve plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /re-review plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /revise plan/i })).toBeDefined();
  });

  it("opens a confirm dialog and calls api.approvePlan with a note on confirm", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^approve plan$/i }));
    expect(screen.getByRole("heading", { name: "Approve Plan" })).toBeDefined();
    expect(screen.getByText(/will approve the current plan/i)).toBeDefined();

    await userEvent.type(screen.getByRole("textbox"), "go ahead");
    await userEvent.click(screen.getByRole("button", { name: /approve & start/i }));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1", "go ahead");
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("closes the confirm dialog without calling the action on cancel", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^approve plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
    expect(screen.queryByText(/will approve the current plan/i)).toBeNull();
  });

  it("does not call onAction when the confirmed action rejects", async () => {
    mockApi.approvePlan.mockRejectedValue(new Error("boom"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^approve plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /approve & start/i }));

    await waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
  });

  it("opens the reject dialog, supports switching modes, and submits feedback", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    expect(screen.getByText(/this will reject the current plan/i)).toBeDefined();

    await userEvent.click(screen.getByText("Start fresh"));
    await userEvent.type(screen.getByPlaceholderText(/describe what should change/i), "redo it");

    const confirmButtons = screen.getAllByRole("button", { name: /reject plan/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", "redo it", "fresh");
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("allows switching the reject mode back to 'iterate' after selecting 'fresh'", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));

    await userEvent.click(screen.getByText("Start fresh"));
    await userEvent.click(screen.getByText("Revise plan"));

    const confirmButtons = screen.getAllByRole("button", { name: /reject plan/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "iterate");
    });
  });

  it("defaults the reject mode to 'iterate' and omits empty feedback", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: /reject plan/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "iterate");
    });
  });

  it("closes the reject dialog via Cancel without submitting", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    await userEvent.type(screen.getByPlaceholderText(/describe what should change/i), "feedback");
    await userEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
    expect(screen.queryByText(/this will reject the current plan/i)).toBeNull();
  });

  it("closes the reject dialog via the backdrop", async () => {
    const { container } = render(
      <ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    const backdrop = container.querySelector(".absolute.inset-0.bg-black\\/60");
    await userEvent.click(backdrop as Element);
    expect(screen.queryByText(/this will reject the current plan/i)).toBeNull();
  });

  it("calls api.reReviewPlan when the Re-review Plan dialog is confirmed", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /re-review plan/i }));
    await userEvent.click(screen.getByRole("button", { name: /^re-review$/i }));
    await waitFor(() => expect(mockApi.reReviewPlan).toHaveBeenCalledWith("run-1", undefined));
  });

  it("calls api.revisePlan when the Revise Plan dialog is confirmed", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^revise plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /^revise$/i }));
    await waitFor(() => expect(mockApi.revisePlan).toHaveBeenCalledWith("run-1", undefined));
  });

  it("shows an Answer Optional Questions button when hasOptionalQuestions is true", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
        hasOptionalQuestions={true}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /answer optional questions/i }));
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  it("does not show Answer Optional Questions when hasOptionalQuestions is false", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /answer optional questions/i })).toBeNull();
  });

  it("shows an Answer Questions button for HumanClarificationNeeded and calls onScrollToQuestions", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^answer questions$/i }));
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls approveReview", async () => {
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /approve & complete/i }));
    await userEvent.click(screen.getByRole("button", { name: /complete run/i }));
    await waitFor(() => expect(mockApi.approveReview).toHaveBeenCalledWith("run-1"));
  });

  it("shows a Pause button for active-category states and calls pauseRun", async () => {
    render(<ActionBar runId="run-1" state="Planning" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: /^pause$/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1"));
  });

  it("shows a Resume button for AIBlocked/HumanClarificationNeeded/Failed and calls resumeRun", async () => {
    render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^resume$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: /^resume$/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1"));
  });

  it("shows a Retry button with a state-specific label and calls retryStage", async () => {
    render(<ActionBar runId="run-1" state="Planning" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /retry planning/i })).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: /retry planning/i }));
    await userEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    await waitFor(() => expect(mockApi.retryStage).toHaveBeenCalledWith("run-1"));
  });

  it("falls back to a generic 'Retry' label for Todo (which maps to 'Start Run')", () => {
    render(<ActionBar runId="run-1" state="Todo" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /start run/i })).toBeDefined();
  });

  it("shows loading state (Working...) while a confirm action is pending", async () => {
    let resolveAction!: (v: unknown) => void;
    mockApi.pauseRun.mockReturnValue(new Promise((res) => (resolveAction = res)));
    render(<ActionBar runId="run-1" state="Planning" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^pause$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: /^pause$/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(screen.getByText("Working...")).toBeDefined();
    resolveAction({ ok: true });
    await waitFor(() => expect(screen.queryByText("Working...")).toBeNull());
  });

  it("shows loading state (Working...) while the reject action is pending", async () => {
    let resolveAction!: (v: unknown) => void;
    mockApi.rejectPlan.mockReturnValue(new Promise((res) => (resolveAction = res)));
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: /reject plan/i });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    expect(screen.getByText("Working...")).toBeDefined();
    resolveAction({ ok: true });
    await waitFor(() => expect(screen.queryByText("Working...")).toBeNull());
  });
});
