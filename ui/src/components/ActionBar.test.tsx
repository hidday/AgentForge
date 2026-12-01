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

const RUN_ID = "run-1";

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.values(mockApi).forEach((fn) => fn.mockResolvedValue({ ok: true }));
  });

  it("renders nothing for a state with no applicable actions", () => {
    const { container } = render(
      <ActionBar runId={RUN_ID} state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  describe("AwaitingPlanApproval", () => {
    it("shows Approve/Reject/Re-review/Revise buttons", () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
      expect(screen.getByRole("button", { name: /Approve Plan/i })).toBeDefined();
      expect(screen.getByRole("button", { name: /Reject Plan/i })).toBeDefined();
      expect(screen.getByRole("button", { name: /Re-review Plan/i })).toBeDefined();
      expect(screen.getByRole("button", { name: /Revise Plan/i })).toBeDefined();
    });

    it("shows the Answer Optional Questions button only when hasOptionalQuestions is true", () => {
      const onScrollToQuestions = vi.fn();
      const { rerender } = render(
        <ActionBar
          runId={RUN_ID}
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          onScrollToQuestions={onScrollToQuestions}
          hasOptionalQuestions={false}
        />,
      );
      expect(screen.queryByRole("button", { name: /Answer Optional Questions/i })).toBeNull();

      rerender(
        <ActionBar
          runId={RUN_ID}
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          onScrollToQuestions={onScrollToQuestions}
          hasOptionalQuestions={true}
        />,
      );
      expect(screen.getByRole("button", { name: /Answer Optional Questions/i })).toBeDefined();
    });

    it("calls onScrollToQuestions when Answer Optional Questions is clicked", async () => {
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
      await userEvent.click(screen.getByRole("button", { name: /Answer Optional Questions/i }));
      expect(onScrollToQuestions).toHaveBeenCalledOnce();
    });

    it("approves the plan with a typed note via the confirm dialog", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: /Approve Plan/i }));
      expect(screen.getByText(/This will approve the current plan/i)).toBeDefined();

      const textarea = screen.getByRole("textbox");
      await userEvent.type(textarea, "extra context");
      await userEvent.click(screen.getByRole("button", { name: /Approve & Start/i }));

      await waitFor(() => {
        expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, "extra context");
        expect(onAction).toHaveBeenCalledOnce();
      });
    });

    it("re-reviews the plan via its confirm dialog", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: /Re-review Plan/i }));
      await userEvent.click(screen.getByRole("button", { name: /^Re-review$/i }));

      await waitFor(() => {
        expect(mockApi.reReviewPlan).toHaveBeenCalledWith(RUN_ID, undefined);
        expect(onAction).toHaveBeenCalledOnce();
      });
    });

    it("revises the plan via its confirm dialog", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: /Revise Plan/i }));
      await userEvent.click(screen.getByRole("button", { name: /^Revise$/i }));

      await waitFor(() => {
        expect(mockApi.revisePlan).toHaveBeenCalledWith(RUN_ID, undefined);
        expect(onAction).toHaveBeenCalledOnce();
      });
    });

    it("opens the custom reject dialog instead of the generic confirm dialog", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
      expect(screen.getByText("Revise plan")).toBeDefined();
      expect(screen.getByText("Start fresh")).toBeDefined();
    });

    it("rejects the plan in default 'iterate' mode with trimmed feedback", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));

      const textarea = screen.getByPlaceholderText(/Optional: describe what should change/i);
      await userEvent.type(textarea, "  needs more detail  ");

      const confirmButtons = screen.getAllByRole("button", { name: /Reject Plan/i });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, "needs more detail", "iterate");
        expect(onAction).toHaveBeenCalledOnce();
      });
    });

    it("switches back to 'iterate' mode after selecting 'fresh'", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));

      await userEvent.click(screen.getByText("Start fresh"));
      await userEvent.click(screen.getByText("Revise plan"));

      const confirmButtons = screen.getAllByRole("button", { name: /Reject Plan/i });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate");
      });
    });

    it("rejects the plan in 'fresh' mode with undefined feedback when left blank", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));

      await userEvent.click(screen.getByText("Start fresh"));
      const confirmButtons = screen.getAllByRole("button", { name: /Reject Plan/i });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "fresh");
      });
    });

    it("closes the reject dialog and resets state when Cancel is clicked", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
      await userEvent.type(
        screen.getByPlaceholderText(/Optional: describe what should change/i),
        "some text",
      );
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      expect(screen.queryByText("Revise plan")).toBeNull();

      // Reopen and confirm the feedback field is blank again (state was reset)
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
      expect(
        (screen.getByPlaceholderText(/Optional: describe what should change/i) as HTMLTextAreaElement)
          .value,
      ).toBe("");
    });

    it("closes the reject dialog and does not call rejectPlan when the backdrop is clicked", async () => {
      const { container } = render(
        <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
      );
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));
      const backdrop = container.querySelector(".absolute.inset-0.bg-black\\/60") as HTMLElement;
      await userEvent.click(backdrop);
      expect(screen.queryByText("Revise plan")).toBeNull();
      expect(mockApi.rejectPlan).not.toHaveBeenCalled();
    });

    it("still closes the reject dialog (without calling onAction) when rejectPlan rejects", async () => {
      mockApi.rejectPlan.mockRejectedValue(new Error("boom"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);
      await userEvent.click(screen.getByRole("button", { name: /^Reject Plan$/i }));

      const confirmButtons = screen.getAllByRole("button", { name: /Reject Plan/i });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(screen.queryByText("Revise plan")).toBeNull();
      });
      expect(onAction).not.toHaveBeenCalled();
    });
  });

  it("shows Approve & Complete for ReadyForHumanReview and completes the run", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/i }));
    await userEvent.click(screen.getByRole("button", { name: /Complete Run/i }));

    await waitFor(() => {
      expect(mockApi.approveReview).toHaveBeenCalledWith(RUN_ID);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  it("shows Pause for an active-category state and pauses the run", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Pause$/i }));
    await userEvent.click(screen.getAllByRole("button", { name: /^Pause$/i }).pop()!);

    await waitFor(() => {
      expect(mockApi.pauseRun).toHaveBeenCalledWith(RUN_ID);
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  describe.each(["AIBlocked", "HumanClarificationNeeded", "Failed"])(
    "Resume button for %s",
    (state) => {
      it("resumes the run", async () => {
        const onAction = vi.fn();
        render(<ActionBar runId={RUN_ID} state={state} onAction={onAction} />);

        await userEvent.click(screen.getByRole("button", { name: /^Resume$/i }));
        await userEvent.click(screen.getAllByRole("button", { name: /^Resume$/i }).pop()!);

        await waitFor(() => {
          expect(mockApi.resumeRun).toHaveBeenCalledWith(RUN_ID);
          expect(onAction).toHaveBeenCalledOnce();
        });
      });
    },
  );

  it("shows the Answer Questions button for HumanClarificationNeeded and calls onScrollToQuestions", async () => {
    const onScrollToQuestions = vi.fn();
    render(
      <ActionBar
        runId={RUN_ID}
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScrollToQuestions}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /^Answer Questions$/i }));
    expect(onScrollToQuestions).toHaveBeenCalledOnce();
  });

  describe.each([
    ["Todo", "Start Run"],
    ["Planning", "Retry Planning"],
    ["PlanRevision", "Retry Plan Revision"],
    ["PlanReview", "Retry Plan Review"],
    ["Implementing", "Retry Execution"],
    ["AIReview", "Retry Code Review"],
    ["AddressingReview", "Retry Remediation"],
  ])("Retry button for %s", (state, label) => {
    it(`shows the '${label}' label and calls retryStage on confirm`, async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state={state} onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: label }));
      // The retry dialog's confirm button is always literally labeled "Retry",
      // regardless of the per-state trigger label.
      await userEvent.click(screen.getByRole("button", { name: "Retry" }));

      await waitFor(() => {
        expect(mockApi.retryStage).toHaveBeenCalledWith(RUN_ID);
        expect(onAction).toHaveBeenCalledOnce();
      });
    });
  });

  it("resets loading and closes the dialog without calling onAction when the action rejects", async () => {
    mockApi.pauseRun.mockRejectedValue(new Error("network down"));
    const onAction = vi.fn();
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Pause$/i }));
    await userEvent.click(screen.getAllByRole("button", { name: /^Pause$/i }).pop()!);

    await waitFor(() => {
      expect(screen.queryByText(/This will pause the run/i)).toBeNull();
    });
    expect(onAction).not.toHaveBeenCalled();
  });

  it("closes the generic confirm dialog via Cancel without calling the action", async () => {
    render(<ActionBar runId={RUN_ID} state="Implementing" onAction={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: /^Pause$/i }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/This will pause the run/i)).toBeNull();
    expect(mockApi.pauseRun).not.toHaveBeenCalled();
  });
});
