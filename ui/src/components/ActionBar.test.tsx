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
      mockApi[key].mockResolvedValue(undefined);
    }
  });

  it("renders nothing for a state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="run-1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve Plan and Reject Plan in AwaitingPlanApproval, plus Re-review and Revise buttons", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Approve Plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Reject Plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Re-review Plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /Revise Plan/i })).toBeDefined();
  });

  it("shows the Answer Optional Questions button only when hasOptionalQuestions is true", () => {
    const { rerender } = render(
      <ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: /Answer Optional Questions/i })).toBeNull();

    rerender(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={true}
      />,
    );
    expect(screen.getByRole("button", { name: /Answer Optional Questions/i })).toBeDefined();
  });

  it("calls onScrollToQuestions when Answer Questions is clicked in HumanClarificationNeeded", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Answer Questions/i }));
    expect(onScrollToQuestions).toHaveBeenCalledTimes(1);
    // HumanClarificationNeeded also offers Resume as a direct action
    expect(screen.getByRole("button", { name: /Resume/i })).toBeDefined();
  });

  it("opens the Approve Plan confirm dialog and calls api.approvePlan with the note on confirm", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Approve Plan$/i }));
    expect(screen.getByText("Approve & Start")).toBeDefined();

    const textarea = screen.getByRole("textbox");
    await userEvent.type(textarea, "watch for edge cases");
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1", "watch for edge cases");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
    // Dialog closes after confirm
    expect(screen.queryByText("Approve & Start")).toBeNull();
  });

  it("does not call onAction when the dialog action rejects, but still closes the dialog", async () => {
    mockApi.approvePlan.mockRejectedValueOnce(new Error("boom"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Approve Plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledTimes(1);
    });
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByText("Approve & Start")).toBeNull();
  });

  it("cancels the generic confirm dialog without calling the action", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^Approve Plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Approve & Start")).toBeNull();
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
  });

  it("opens and confirms the Re-review Plan dialog", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /Re-review Plan/i }));
    await userEvent.click(screen.getByRole("button", { name: "Re-review" }));
    await waitFor(() => {
      expect(mockApi.reReviewPlan).toHaveBeenCalledWith("run-1", undefined);
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("opens and confirms the Revise Plan dialog", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /^Revise Plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));
    await waitFor(() => {
      expect(mockApi.revisePlan).toHaveBeenCalledWith("run-1", undefined);
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("shows Approve & Complete in ReadyForHumanReview and calls api.approveReview", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/i }));
    await userEvent.click(screen.getByRole("button", { name: "Complete Run" }));
    await waitFor(() => {
      expect(mockApi.approveReview).toHaveBeenCalledWith("run-1");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("shows Pause for an active-category state and calls api.pauseRun", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="Implementing" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /^Pause$/i }));
    const confirmButtons = screen.getAllByRole("button", { name: "Pause" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);
    await waitFor(() => {
      expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it.each(["AIBlocked", "HumanClarificationNeeded", "Failed"])(
    "shows Resume for %s and calls api.resumeRun",
    async (state) => {
      const onAction = vi.fn();
      render(<ActionBar runId="run-1" state={state} onAction={onAction} />);
      await userEvent.click(screen.getByRole("button", { name: /^Resume$/i }));
      const confirmButtons = screen.getAllByRole("button", { name: "Resume" });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);
      await waitFor(() => {
        expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1");
        expect(onAction).toHaveBeenCalledTimes(1);
      });
    },
  );

  it.each([
    ["Todo", "Start Run"],
    ["Planning", "Retry Planning"],
    ["PlanRevision", "Retry Plan Revision"],
    ["PlanReview", "Retry Plan Review"],
    ["Implementing", "Retry Execution"],
    ["AIReview", "Retry Code Review"],
    ["AddressingReview", "Retry Remediation"],
  ])("shows the correct retry label for %s and calls api.retryStage on confirm", async (state, label) => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state={state} onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}$`, "i") }));
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(mockApi.retryStage).toHaveBeenCalledWith("run-1");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("opens the reject dialog, defaults to iterate mode, and submits trimmed feedback with mode", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    expect(screen.getByText("Iterate with full context")).toBeDefined();

    const textarea = screen.getByPlaceholderText(
      "Optional: describe what should change in the next plan...",
    );
    await userEvent.type(textarea, "  please simplify  ");

    const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", "please simplify", "iterate");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("submits undefined feedback and 'fresh' mode when fresh is selected and the textarea is left blank", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    await userEvent.click(screen.getByText("Start fresh"));

    const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
    await userEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "fresh");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("cancels the reject dialog via the Cancel button without calling the API, clearing state", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));

    const textarea = screen.getByPlaceholderText(
      "Optional: describe what should change in the next plan...",
    );
    await userEvent.type(textarea, "abandoned feedback");

    const cancelButtons = screen.getAllByRole("button", { name: "Cancel" });
    await userEvent.click(cancelButtons[cancelButtons.length - 1]);

    expect(screen.queryByText("Iterate with full context")).toBeNull();
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();

    // Re-opening shows a cleared textarea (confirms state reset on cancel)
    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    const reopenedTextarea = screen.getByPlaceholderText(
      "Optional: describe what should change in the next plan...",
    ) as HTMLTextAreaElement;
    expect(reopenedTextarea.value).toBe("");
  });

  it("cancels the reject dialog via the backdrop overlay", async () => {
    const { container } = render(
      <ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
    const overlay = container.querySelector(".absolute.inset-0.bg-black\\/60");
    expect(overlay).not.toBeNull();
    await userEvent.click(overlay as Element);
    expect(screen.queryByText("Iterate with full context")).toBeNull();
  });
});
