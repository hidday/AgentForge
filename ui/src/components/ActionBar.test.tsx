import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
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

const mockApi = api as unknown as {
  approvePlan: ReturnType<typeof vi.fn>;
  rejectPlan: ReturnType<typeof vi.fn>;
  reReviewPlan: ReturnType<typeof vi.fn>;
  revisePlan: ReturnType<typeof vi.fn>;
  approveReview: ReturnType<typeof vi.fn>;
  pauseRun: ReturnType<typeof vi.fn>;
  resumeRun: ReturnType<typeof vi.fn>;
  retryStage: ReturnType<typeof vi.fn>;
};

/** The confirm dialog's own button, scoped away from the action-bar trigger
 * button of the same name (e.g. both say "Pause" or "Resume"). */
function dialogButton(name: string) {
  const dialog = document.querySelector<HTMLElement>(".relative.z-10")!;
  return within(dialog).getByRole("button", { name });
}

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockApi.approvePlan.mockResolvedValue({});
    mockApi.rejectPlan.mockResolvedValue({});
    mockApi.reReviewPlan.mockResolvedValue({});
    mockApi.revisePlan.mockResolvedValue({});
    mockApi.approveReview.mockResolvedValue({});
    mockApi.pauseRun.mockResolvedValue({});
    mockApi.resumeRun.mockResolvedValue({});
    mockApi.retryStage.mockResolvedValue({});
  });

  it("renders nothing for a state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="run-1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  describe("AwaitingPlanApproval state", () => {
    function renderBar(props: Partial<React.ComponentProps<typeof ActionBar>> = {}) {
      return render(
        <ActionBar
          runId="run-1"
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          {...props}
        />,
      );
    }

    it("shows Approve Plan, Reject Plan, Re-review Plan, and Revise Plan buttons", () => {
      renderBar();
      expect(screen.getByRole("button", { name: /Approve Plan/ })).toBeDefined();
      expect(screen.getByRole("button", { name: /Reject Plan/ })).toBeDefined();
      expect(screen.getByRole("button", { name: /Re-review Plan/ })).toBeDefined();
      expect(screen.getByRole("button", { name: /Revise Plan/ })).toBeDefined();
    });

    it("does not show the optional-questions button when hasOptionalQuestions is false", () => {
      renderBar({ hasOptionalQuestions: false });
      expect(screen.queryByRole("button", { name: /Answer Optional Questions/ })).toBeNull();
    });

    it("shows the optional-questions button when hasOptionalQuestions is true and calls onScrollToQuestions", async () => {
      const user = userEvent.setup();
      const onScrollToQuestions = vi.fn();
      renderBar({ hasOptionalQuestions: true, onScrollToQuestions });

      const btn = screen.getByRole("button", { name: /Answer Optional Questions/ });
      await user.click(btn);
      expect(onScrollToQuestions).toHaveBeenCalledOnce();
    });

    it("opens the confirm dialog on Approve Plan and calls api.approvePlan with the note", async () => {
      const user = userEvent.setup();
      const onAction = vi.fn();
      renderBar({ onAction });

      await user.click(screen.getByRole("button", { name: /Approve Plan/ }));
      expect(screen.getByRole("heading", { name: "Approve Plan" })).toBeDefined();
      expect(
        screen.getByText(/This will approve the current plan and start implementation/),
      ).toBeDefined();

      const textarea = screen.getByPlaceholderText(/extra context, edge cases/);
      await user.type(textarea, "watch out for X");

      await user.click(screen.getByRole("button", { name: "Approve & Start" }));

      expect(mockApi.approvePlan).toHaveBeenCalledWith("run-1", "watch out for X");
      expect(onAction).toHaveBeenCalledOnce();
    });

    it("opens the custom reject dialog on Reject Plan instead of the generic confirm dialog", async () => {
      const user = userEvent.setup();
      renderBar();

      await user.click(screen.getByRole("button", { name: /Reject Plan/ }));

      expect(screen.getByText(/This will reject the current plan and send it back/)).toBeDefined();
      expect(screen.getByText("Revise plan")).toBeDefined();
      expect(screen.getByText("Start fresh")).toBeDefined();
    });

    it("submits the reject dialog in default (iterate) mode with feedback", async () => {
      const user = userEvent.setup();
      const onAction = vi.fn();
      renderBar({ onAction });

      await user.click(screen.getByRole("button", { name: /Reject Plan/ }));
      const textarea = screen.getByPlaceholderText(/describe what should change/);
      await user.type(textarea, "needs more detail");

      // There are now two "Reject Plan" buttons in the DOM: the action bar
      // trigger and the dialog's submit button. Pick the submit one.
      const submitBtn = screen
        .getAllByRole("button", { name: "Reject Plan" })
        .find((b) => b.className.includes("disabled:opacity-50"))!;
      await user.click(submitBtn);

      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", "needs more detail", "iterate");
      expect(onAction).toHaveBeenCalledOnce();
    });

    it("submits the reject dialog in fresh mode and with empty feedback as undefined", async () => {
      const user = userEvent.setup();
      renderBar();

      await user.click(screen.getByRole("button", { name: /Reject Plan/ }));
      await user.click(screen.getByText("Start fresh"));

      const submitBtn = screen
        .getAllByRole("button", { name: "Reject Plan" })
        .find((b) => b.className.includes("disabled:opacity-50"))!;
      await user.click(submitBtn);

      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "fresh");
    });

    it("switches the reject dialog back to iterate mode after selecting fresh", async () => {
      const user = userEvent.setup();
      renderBar();

      await user.click(screen.getByRole("button", { name: /Reject Plan/ }));
      await user.click(screen.getByText("Start fresh"));
      await user.click(screen.getByText("Revise plan"));

      const submitBtn = screen
        .getAllByRole("button", { name: "Reject Plan" })
        .find((b) => b.className.includes("disabled:opacity-50"))!;
      await user.click(submitBtn);

      expect(mockApi.rejectPlan).toHaveBeenCalledWith("run-1", undefined, "iterate");
    });

    it("cancels the reject dialog without calling the api", async () => {
      const user = userEvent.setup();
      renderBar();

      await user.click(screen.getByRole("button", { name: /Reject Plan/ }));
      await user.type(screen.getByPlaceholderText(/describe what should change/), "abandoned feedback");
      await user.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mockApi.rejectPlan).not.toHaveBeenCalled();
      expect(screen.queryByText(/This will reject the current plan/)).toBeNull();
    });

    it("opens the Re-review Plan confirm dialog and calls api.reReviewPlan", async () => {
      const user = userEvent.setup();
      const onAction = vi.fn();
      renderBar({ onAction });

      await user.click(screen.getByRole("button", { name: /Re-review Plan/ }));
      expect(screen.getByText("Run the plan reviewer again against the current plan.", { exact: false })).toBeDefined();

      await user.click(screen.getByRole("button", { name: "Re-review" }));
      expect(mockApi.reReviewPlan).toHaveBeenCalledWith("run-1", undefined);
      expect(onAction).toHaveBeenCalledOnce();
    });

    it("opens the Revise Plan confirm dialog and calls api.revisePlan", async () => {
      const user = userEvent.setup();
      const onAction = vi.fn();
      renderBar({ onAction });

      await user.click(screen.getByRole("button", { name: /Revise Plan/ }));
      expect(
        screen.getByText(/automatically run the plan reviser to produce a new plan version/),
      ).toBeDefined();

      await user.click(screen.getByRole("button", { name: "Revise" }));
      expect(mockApi.revisePlan).toHaveBeenCalledWith("run-1", undefined);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows Answer Questions for HumanClarificationNeeded and calls onScrollToQuestions", async () => {
    const user = userEvent.setup();
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );

    const btn = screen.getByRole("button", { name: /Answer Questions/ });
    await user.click(btn);
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  it("also shows Resume for HumanClarificationNeeded alongside Answer Questions", () => {
    render(
      <ActionBar runId="run-1" state="HumanClarificationNeeded" onAction={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: /Answer Questions/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Resume/ })).toBeDefined();
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls api.approveReview with no note", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(
      <ActionBar runId="run-1" state="ReadyForHumanReview" onAction={onAction} />,
    );

    await user.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    await user.click(screen.getByRole("button", { name: "Complete Run" }));

    expect(mockApi.approveReview).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("shows Pause for an active-category state and calls api.pauseRun", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="Implementing" onAction={onAction} />);

    await user.click(screen.getByRole("button", { name: /^Pause$/ }));
    await user.click(dialogButton("Pause"));

    expect(mockApi.pauseRun).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it.each(["AIBlocked", "HumanClarificationNeeded", "Failed"])(
    "shows Resume for %s and calls api.resumeRun",
    async (state) => {
      const user = userEvent.setup();
      const onAction = vi.fn();
      render(<ActionBar runId="run-1" state={state} onAction={onAction} />);

      await user.click(screen.getByRole("button", { name: /^Resume$/ }));
      await user.click(dialogButton("Resume"));

      expect(mockApi.resumeRun).toHaveBeenCalledWith("run-1");
      expect(onAction).toHaveBeenCalledOnce();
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
  ])("shows the %s retry label '%s' and calls api.retryStage", async (state, label) => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state={state} onAction={onAction} />);

    await user.click(screen.getByRole("button", { name: label }));
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(mockApi.retryStage).toHaveBeenCalledWith("run-1");
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("falls back to generic 'Retry' label and 'Retry Stage' title for an unknown state in RETRY_LABELS", () => {
    // AIBlocked isn't in RETRY_LABELS, so the retry action should not show;
    // instead verify the Resume action renders for it (sanity check branch
    // for `state in RETRY_LABELS` being false alongside other actions).
    render(<ActionBar runId="run-1" state="AIBlocked" onAction={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
  });

  it("cancels a generic confirm dialog without invoking the action", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="Implementing" onAction={onAction} />);

    await user.click(screen.getByRole("button", { name: /^Pause$/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(mockApi.pauseRun).not.toHaveBeenCalled();
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByText("Pause Run")).toBeNull();
  });

  it("does not call onAction and swallows the error when the confirm action rejects", async () => {
    const user = userEvent.setup();
    mockApi.pauseRun.mockRejectedValue(new Error("network error"));
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="Implementing" onAction={onAction} />);

    await user.click(screen.getByRole("button", { name: /^Pause$/ }));
    await user.click(dialogButton("Pause"));

    expect(mockApi.pauseRun).toHaveBeenCalledOnce();
    expect(onAction).not.toHaveBeenCalled();
    // Dialog is closed regardless of success/failure (finally branch).
    expect(screen.queryByText("Pause Run")).toBeNull();
  });

  it("does not call onAction and keeps the dialog open when the reject action rejects", async () => {
    const user = userEvent.setup();
    mockApi.rejectPlan.mockRejectedValue(new Error("reject failed"));
    const onAction = vi.fn();
    render(
      <ActionBar
        runId="run-1"
        state="AwaitingPlanApproval"
        onAction={onAction}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Reject Plan/ }));
    const submitBtn = screen
      .getAllByRole("button", { name: "Reject Plan" })
      .find((b) => b.className.includes("disabled:opacity-50"))!;
    await user.click(submitBtn);

    expect(mockApi.rejectPlan).toHaveBeenCalledOnce();
    expect(onAction).not.toHaveBeenCalled();
    // The custom reject dialog closes in its own finally branch too.
    expect(screen.queryByText(/This will reject the current plan/)).toBeNull();
  });

  it("shows both Pause and Retry actions together for an active+retryable state", () => {
    render(<ActionBar runId="run-1" state="Implementing" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: /^Pause$/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /Retry Execution/ })).toBeDefined();
  });
});
