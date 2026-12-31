import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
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
      mockApi[key]!.mockResolvedValue({ ok: true });
    }
  });

  it("renders nothing for a state with no applicable actions", () => {
    const { container } = render(
      <ActionBar runId="run-1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve Plan and Reject Plan in AwaitingPlanApproval", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Approve Plan/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Reject Plan/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Re-review Plan/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Revise Plan/ })).toBeDefined();
  });

  it("opens a confirmation dialog and calls approvePlan with the note on confirm", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve Plan/ }));

    expect(screen.getByText("This will approve the current plan and start implementation. The AI agent will begin coding.")).toBeDefined();

    const textarea = screen.getByPlaceholderText(/extra context/);
    await userEvent.type(textarea, "watch the migration");

    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));

    expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1", "watch the migration");
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce());
  });

  it("closes the confirmation dialog on cancel without calling the API", async () => {
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    expect(screen.getByText("Approve & Complete", { selector: "h3" })).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("Approve & Complete", { selector: "h3" })).toBeNull();
    expect(mockApi.approveReview).not.toHaveBeenCalled();
  });

  it("still closes the dialog and resets loading if the confirmed action rejects", async () => {
    mockApi.approveReview!.mockRejectedValue(new Error("boom"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    await userEvent.click(screen.getByRole("button", { name: "Complete Run" }));

    await vi.waitFor(() =>
      expect(screen.queryByText("Approve & Complete", { selector: "h3" })).toBeNull(),
    );
    expect(onAction).not.toHaveBeenCalled();
  });

  it("shows a Pause action for active-category states and calls pauseRun", async () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Pause/ }));
    const pauseButtons = screen.getAllByRole("button", { name: "Pause" });
    await userEvent.click(pauseButtons[pauseButtons.length - 1]!);

    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1");
  });

  it("shows a Resume action for AIBlocked/HumanClarificationNeeded/Failed and calls resumeRun", async () => {
    render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Resume/ }));
    const resumeButtons = screen.getAllByRole("button", { name: "Resume" });
    await userEvent.click(resumeButtons[resumeButtons.length - 1]!);

    expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1");
  });

  it("shows a labeled retry action for a retryable state and calls retryStage", async () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: "Retry Execution" }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(mockApi.retryStage).toHaveBeenCalledWith("run-1");
  });

  it("calls reReviewPlan with the note from its dialog", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Re-review Plan/ }));
    const textarea = screen.getByPlaceholderText(/focus on the test plan/);
    await userEvent.type(textarea, "check rollback");
    await userEvent.click(screen.getByRole("button", { name: "Re-review" }));

    expect(mockApi.reReviewPlan).toHaveBeenCalledWith("run-1", "check rollback");
  });

  it("calls revisePlan with the note from its dialog", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Revise Plan/ }));
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));

    expect(mockApi.revisePlan).toHaveBeenCalledWith("run-1", undefined);
  });

  it("shows an Answer Questions button in HumanClarificationNeeded and scrolls to the panel", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: /Answer Questions/ }));
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  it("shows an Answer Optional Questions button only when hasOptionalQuestions is true", () => {
    const { rerender } = render(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={true}
      />,
    );
    expect(screen.getByRole("button", { name: /Answer Optional Questions/ })).toBeDefined();

    rerender(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={false}
      />,
    );
    expect(screen.queryByRole("button", { name: /Answer Optional Questions/ })).toBeNull();
  });

  it("opens the reject dialog, defaults to iterate mode, and submits feedback and mode", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan/ }));
    expect(screen.getByText("This will reject the current plan and send it back for re-planning.")).toBeDefined();

    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "needs rollback plan");

    const rejectButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(rejectButtons[rejectButtons.length - 1]!);

    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", "needs rollback plan", "iterate");
    await vi.waitFor(() => expect(onAction).toHaveBeenCalledOnce());
  });

  it("switches the reject dialog to fresh mode and back to iterate mode", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan/ }));
    await userEvent.click(screen.getByText("Start fresh"));
    await userEvent.click(screen.getByText("Revise plan"));

    const rejectButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(rejectButtons[rejectButtons.length - 1]!);

    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "iterate");
  });

  it("switches the reject dialog to fresh mode and submits with no feedback as undefined", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan/ }));
    await userEvent.click(screen.getByText("Start fresh"));

    const rejectButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(rejectButtons[rejectButtons.length - 1]!);

    expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "fresh");
  });

  it("cancels the reject dialog via the Cancel button without calling rejectPlan", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan/ }));
    const cancelButtons = screen.getAllByRole("button", { name: "Cancel" });
    await userEvent.click(cancelButtons[cancelButtons.length - 1]!);

    expect(
      screen.queryByText("This will reject the current plan and send it back for re-planning."),
    ).toBeNull();
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
  });

  it("cancels the reject dialog via the backdrop click", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan/ }));
    const backdrops = document.querySelectorAll(".absolute.inset-0");
    await userEvent.click(backdrops[backdrops.length - 1]!);

    expect(
      screen.queryByText("This will reject the current plan and send it back for re-planning."),
    ).toBeNull();
  });
});
