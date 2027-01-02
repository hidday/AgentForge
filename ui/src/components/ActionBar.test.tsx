import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/api/client.ts", () => ({
  api: {
    approvePlan: vi.fn().mockResolvedValue({ ok: true }),
    rejectPlan: vi.fn().mockResolvedValue({ ok: true }),
    reReviewPlan: vi.fn().mockResolvedValue({ ok: true }),
    revisePlan: vi.fn().mockResolvedValue({ ok: true }),
    approveReview: vi.fn().mockResolvedValue({ ok: true }),
    pauseRun: vi.fn().mockResolvedValue({ ok: true }),
    resumeRun: vi.fn().mockResolvedValue({ ok: true }),
    retryStage: vi.fn().mockResolvedValue({ ok: true }),
  },
}));

import { ActionBar } from "./ActionBar.tsx";
import { api } from "@/api/client.ts";

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when no action applies to the current state", () => {
    const { container } = render(
      <ActionBar runId="run-1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve/Reject plan buttons, Re-review and Revise buttons while AwaitingPlanApproval", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Approve Plan/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Reject Plan/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Re-review Plan/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Revise Plan/ })).toBeDefined();
  });

  it("opens the confirm dialog and calls api.approvePlan with the entered note on confirm", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /Approve Plan/ }));
    expect(screen.getByText(/This will approve the current plan/)).toBeDefined();

    const textarea = screen.getByPlaceholderText(/extra context/);
    await userEvent.type(textarea, "watch the cache layer");
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));

    await waitFor(() => {
      expect(api.approvePlan).toHaveBeenCalledWith("run-1", "watch the cache layer");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("cancelling the confirm dialog does not call the API", async () => {
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.approveReview).not.toHaveBeenCalled();
    expect(screen.queryByText(/mark the run as complete/)).toBeNull();
  });

  it("opens the custom reject dialog (not the generic ConfirmDialog) for Reject Plan", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    expect(screen.getByText("This will reject the current plan and send it back for re-planning.")).toBeDefined();
    expect(screen.getByText("Revise plan")).toBeDefined();
    expect(screen.getByText("Start fresh")).toBeDefined();
  });

  it("submits the reject dialog in 'iterate' mode by default with trimmed feedback", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "  needs more detail  ");
    await userEvent.click(screen.getAllByRole("button", { name: "Reject Plan" }).at(-1)!);

    await waitFor(() => {
      expect(api.rejectPlan).toHaveBeenCalledWith("run-1", "needs more detail", "iterate");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("submits the reject dialog in 'fresh' mode with undefined feedback when left blank", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    await userEvent.click(screen.getByText("Start fresh"));
    await userEvent.click(screen.getAllByRole("button", { name: "Reject Plan" }).at(-1)!);

    await waitFor(() => {
      expect(api.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "fresh");
    });
  });

  it("closes the reject dialog and resets its fields when cancelled", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "some feedback");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("This will reject the current plan and send it back for re-planning.")).toBeNull();
    expect(api.rejectPlan).not.toHaveBeenCalled();

    // Reopening should show the field reset, not the stale feedback.
    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    expect((screen.getByPlaceholderText(/describe what should change/) as HTMLTextAreaElement).value).toBe("");
  });

  it("shows a Pause button for any active-category state and calls pauseRun on confirm", async () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    await userEvent.click(screen.getAllByRole("button", { name: "Pause" }).at(-1)!);
    await waitFor(() => expect(api.pauseRun).toHaveBeenCalledWith("run-1"));
  });

  it("shows a Resume button for AIBlocked, HumanClarificationNeeded and Failed states", async () => {
    const { rerender } = render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Resume/ })).toBeDefined();

    rerender(<ActionBar runId="run-1" state="HumanClarificationNeeded" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Resume/ })).toBeDefined();

    rerender(<ActionBar runId="run-1" state="Failed" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Resume/ })).toBeDefined();
  });

  it("calls resumeRun when the Resume confirm dialog is accepted", async () => {
    render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Resume" }));
    await userEvent.click(screen.getAllByRole("button", { name: "Resume" }).at(-1)!);
    await waitFor(() => expect(api.resumeRun).toHaveBeenCalledWith("run-1"));
  });

  it("shows a state-specific retry label for a retryable state and calls retryStage on confirm", async () => {
    render(<ActionBar runId="run-1" state="Planning" onAction={vi.fn()} />);
    const retryBtn = screen.getByRole("button", { name: /Retry Planning/ });
    expect(retryBtn).toBeDefined();
    await userEvent.click(retryBtn);
    expect(screen.getByText(/Re-run the current stage \(Planning\)/)).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.retryStage).toHaveBeenCalledWith("run-1"));
  });

  it("uses the 'Start Run' label for the Todo state's retry action", () => {
    render(<ActionBar runId="run-1" state="Todo" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Start Run" })).toBeDefined();
  });

  it("shows the Answer Questions button for HumanClarificationNeeded and calls onScrollToQuestions", async () => {
    const onScroll = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScroll}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Answer Questions/ }));
    expect(onScroll).toHaveBeenCalledTimes(1);
  });

  it("shows the optional-questions button only when hasOptionalQuestions is true during AwaitingPlanApproval", () => {
    const { rerender } = render(
      <ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} hasOptionalQuestions={false} />,
    );
    expect(screen.queryByRole("button", { name: /Answer Optional Questions/ })).toBeNull();

    rerender(
      <ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} hasOptionalQuestions />,
    );
    expect(screen.getByRole("button", { name: /Answer Optional Questions/ })).toBeDefined();
  });

  it("opens the Re-review dialog and calls api.reReviewPlan with the note", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Re-review Plan" }));
    const textarea = screen.getByPlaceholderText(/focus on the test plan/);
    await userEvent.type(textarea, "check auth edge cases");
    await userEvent.click(screen.getByRole("button", { name: "Re-review" }));
    await waitFor(() =>
      expect(api.reReviewPlan).toHaveBeenCalledWith("run-1", "check auth edge cases"),
    );
  });

  it("opens the Revise dialog and calls api.revisePlan with the note", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Revise Plan" }));
    const textarea = screen.getByPlaceholderText(/tighten the rollout step/);
    await userEvent.type(textarea, "simplify step 3");
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));
    await waitFor(() => expect(api.revisePlan).toHaveBeenCalledWith("run-1", "simplify step 3"));
  });

  it("does not call onAction when the confirmed action rejects", async () => {
    vi.mocked(api.approveReview).mockRejectedValueOnce(new Error("server error"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    await userEvent.click(screen.getByRole("button", { name: "Complete Run" }));

    await waitFor(() => expect(api.approveReview).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
  });

  it("does not call onAction when the reject-plan request rejects, but still closes the dialog", async () => {
    vi.mocked(api.rejectPlan).mockRejectedValueOnce(new Error("boom"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    await userEvent.click(screen.getAllByRole("button", { name: "Reject Plan" }).at(-1)!);

    await waitFor(() => expect(api.rejectPlan).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByText("This will reject the current plan and send it back for re-planning.")).toBeNull();
  });
});
