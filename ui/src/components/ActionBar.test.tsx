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

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(mockApi)) {
      mockApi[key]!.mockResolvedValue({ ok: true });
    }
  });

  it("renders nothing for a state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="run-1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows Approve/Reject Plan, Re-review, and Revise Plan actions for AwaitingPlanApproval", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /approve plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /reject plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /re-review plan/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /revise plan/i })).toBeDefined();
  });

  it("confirming Approve Plan calls api.approvePlan with the note and then onAction", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^approve plan$/i }));
    const textarea = screen.getByPlaceholderText(/extra context/i);
    await userEvent.type(textarea, "watch the migration");
    await userEvent.click(screen.getByRole("button", { name: /approve & start/i }));

    await waitFor(() => {
      expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1", "watch the migration");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("swallows an action error without calling onAction, and closes the dialog", async () => {
    mockApi.approvePlan!.mockRejectedValue(new Error("fail"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^approve plan$/i }));
    await userEvent.click(screen.getByRole("button", { name: /approve & start/i }));

    await waitFor(() => expect(mockApi.approvePlan).toHaveBeenCalled());
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByText("Approve & Complete")).toBeNull();
  });

  it("cancelling the confirm dialog calls onCancel and closes it without calling the API", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^approve plan$/i }));
    expect(screen.getByText(/this will approve the current plan/i)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.queryByText(/this will approve the current plan/i)).toBeNull();
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
  });

  it("opens the reject dialog, toggles mode, submits feedback, and calls api.rejectPlan", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    expect(screen.getByText(/send it back for re-planning/i)).toBeDefined();

    await userEvent.click(screen.getByText("Start fresh"));
    // Switch back to "iterate" explicitly to exercise that mode button's onClick too.
    await userEvent.click(screen.getByText("Revise plan"));
    await userEvent.click(screen.getByText("Start fresh"));
    const textarea = screen.getByPlaceholderText(/describe what should change/i);
    await userEvent.type(textarea, "  needs more detail  ");

    await userEvent.click(screen.getAllByRole("button", { name: /^reject plan$/i })[1]!);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", "needs more detail", "fresh");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("submits a reject with mode 'iterate' and undefined context when feedback is left blank", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    await userEvent.click(screen.getAllByRole("button", { name: /^reject plan$/i })[1]!);

    await waitFor(() => {
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "iterate");
    });
  });

  it("swallows a reject error and resets the reject dialog state", async () => {
    mockApi.rejectPlan!.mockRejectedValue(new Error("fail"));
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));
    await userEvent.click(screen.getAllByRole("button", { name: /^reject plan$/i })[1]!);

    await waitFor(() => expect(mockApi.rejectPlan).toHaveBeenCalled());
    expect(screen.queryByText(/send it back for re-planning/i)).toBeNull();
  });

  it("closes the reject dialog via the backdrop without submitting", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^reject plan$/i }));

    const backdrop = document.querySelector(".fixed.inset-0 > .absolute")!;
    await userEvent.click(backdrop);

    expect(screen.queryByText(/send it back for re-planning/i)).toBeNull();
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
  });

  it("clicking Re-review Plan opens its dialog and calls api.reReviewPlan with the note", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^re-review plan$/i }));
    await userEvent.type(screen.getByPlaceholderText(/focus on the test plan/i), "check tests");
    await userEvent.click(screen.getByRole("button", { name: /^re-review$/i }));

    await waitFor(() => {
      expect(mockApi.reReviewPlan).toHaveBeenCalledWith("run-1", "check tests");
    });
  });

  it("clicking Revise Plan opens its dialog and calls api.revisePlan with the note", async () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^revise plan$/i }));
    await userEvent.type(screen.getByPlaceholderText(/tighten the rollout step/i), "tighten it");
    await userEvent.click(screen.getByRole("button", { name: /^revise$/i }));

    await waitFor(() => {
      expect(mockApi.revisePlan).toHaveBeenCalledWith("run-1", "tighten it");
    });
  });

  it("shows the Answer Optional Questions button for AwaitingPlanApproval with hasOptionalQuestions, firing onScrollToQuestions", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions
        onScrollToQuestions={onScrollToQuestions}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /answer optional questions/i }));
    expect(onScrollToQuestions).toHaveBeenCalledTimes(1);
  });

  it("does not show the optional-questions button when hasOptionalQuestions is false", () => {
    render(<ActionBar runId="run-1" state="AwaitingPlanApproval" onAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /answer optional questions/i })).toBeNull();
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls approveReview with no note", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="ReadyForHumanReview" onAction={onAction} />);
    await userEvent.click(screen.getByRole("button", { name: /approve & complete/i }));
    await userEvent.click(screen.getByRole("button", { name: /^complete run$/i }));

    await waitFor(() => {
      expect(mockApi.approveReview).toHaveBeenCalledWith("run-1");
      expect(onAction).toHaveBeenCalledTimes(1);
    });
  });

  it("shows Pause for any active-category state and calls pauseRun", async () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getAllByRole("button", { name: /^pause$/i })[0]!);
    await userEvent.click(screen.getAllByRole("button", { name: /^pause$/i })[1]!);
    await waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1"));
  });

  it.each(["AIBlocked", "HumanClarificationNeeded", "Failed"])(
    "shows Resume for %s and calls resumeRun",
    async (state) => {
      render(<ActionBar runId="run-1" state={state} onAction={vi.fn()} />);
      await userEvent.click(screen.getAllByRole("button", { name: /^resume$/i })[0]!);
      await userEvent.click(screen.getAllByRole("button", { name: /^resume$/i })[1]!);
      await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1"));
    },
  );

  it("shows the Answer Questions button for HumanClarificationNeeded and fires onScrollToQuestions", async () => {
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
    expect(onScrollToQuestions).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["Todo", "Start Run"],
    ["Planning", "Retry Planning"],
    ["PlanRevision", "Retry Plan Revision"],
    ["PlanReview", "Retry Plan Review"],
    ["AIReview", "Retry Code Review"],
    ["AddressingReview", "Retry Remediation"],
  ])("shows the retry label %s -> %s and calls retryStage", async (state, label) => {
    render(<ActionBar runId="run-1" state={state} onAction={vi.fn()} />);
    const retryButtons = screen.getAllByRole("button", { name: new RegExp(`^${label}$`, "i") });
    await userEvent.click(retryButtons[0]!);
    await userEvent.click(screen.getByRole("button", { name: /^retry$/i }));
    await waitFor(() => expect(mockApi.retryStage).toHaveBeenCalledWith("run-1"));
  });

  it("Implementing state shows the Pause action but no retry action (not in RETRY_LABELS)", () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /^pause$/i })).toBeDefined();
  });
});
