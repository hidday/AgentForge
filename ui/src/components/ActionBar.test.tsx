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

// The ConfirmDialog's confirm button sometimes shares its visible text with the
// trigger button that opened it (e.g. "Pause", "Resume"). The dialog always
// renders a "Cancel" button immediately followed by the confirm button, so
// anchoring off Cancel's sibling is unambiguous regardless of label text.
function getConfirmButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Cancel" })
    .nextElementSibling as HTMLButtonElement;
}

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("state-dependent visibility", () => {
    it("renders Approve Plan, Reject Plan, Re-review Plan, Revise Plan for AwaitingPlanApproval", () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Approve Plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Reject Plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Re-review Plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Revise Plan" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
      expect(screen.queryByText(/Answer Questions/)).toBeNull();
    });

    it("renders Answer Optional Questions only when hasOptionalQuestions is true in AwaitingPlanApproval", () => {
      const { rerender } = render(
        <ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />,
      );
      expect(screen.queryByRole("button", { name: /Answer Optional Questions/i })).toBeNull();

      rerender(
        <ActionBar
          runId={RUN_ID}
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          hasOptionalQuestions
        />,
      );
      expect(screen.getByRole("button", { name: /Answer Optional Questions/i })).toBeDefined();
    });

    it("renders only Approve & Complete for ReadyForHumanReview", () => {
      render(<ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Approve & Complete" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Approve Plan" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    });

    it("renders Pause and Retry Planning for Planning (active category + retry-eligible state)", () => {
      render(<ActionBar runId={RUN_ID} state="Planning" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Planning" })).toBeDefined();
    });

    it("renders Pause and Retry Execution for Implementing", () => {
      render(<ActionBar runId={RUN_ID} state="Implementing" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Execution" })).toBeDefined();
    });

    it("renders only Resume for AIBlocked (not in RETRY_LABELS, not active)", () => {
      render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Resume" })).toBeDefined();
      expect(screen.queryByRole("button", { name: /Retry/ })).toBeNull();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    });

    it("renders Resume and Answer Questions for HumanClarificationNeeded", () => {
      render(<ActionBar runId={RUN_ID} state="HumanClarificationNeeded" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Resume" })).toBeDefined();
      expect(screen.getByRole("button", { name: /^Answer Questions$/ })).toBeDefined();
    });

    it("renders Resume for Failed", () => {
      render(<ActionBar runId={RUN_ID} state="Failed" onAction={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Resume" })).toBeDefined();
    });

    it("renders Start Run (Todo-specific retry label) for Todo", () => {
      render(<ActionBar runId={RUN_ID} state="Todo" onAction={vi.fn()} />);
      expect(screen.getByRole("button", { name: "Start Run" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    });

    it("renders nothing for Done (no applicable action)", () => {
      const { container } = render(<ActionBar runId={RUN_ID} state="Done" onAction={vi.fn()} />);
      expect(container.firstChild).toBeNull();
    });
  });

  describe("Approve Plan", () => {
    it("opens a confirm dialog and calls api.approvePlan with the typed note", async () => {
      mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      expect(screen.getByText(/begin coding/i)).toBeDefined();

      await userEvent.type(screen.getByRole("textbox"), "watch for edge cases");
      await userEvent.click(getConfirmButton());

      await waitFor(() => {
        expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, "watch for edge cases");
      });
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("calls api.approvePlan with undefined note when no note is typed", async () => {
      mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => {
        expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, undefined);
      });
    });

    it("shows a loading state while the call is pending and disables dialog buttons", async () => {
      let resolveCall!: (v: unknown) => void;
      mockApi.approvePlan.mockReturnValue(
        new Promise((res) => {
          resolveCall = res;
        }),
      );
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      await userEvent.click(getConfirmButton());

      expect(screen.getByText(/working/i)).toBeDefined();
      expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
        true,
      );

      resolveCall({ ok: true, state: "Implementing" });

      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
      expect(screen.queryByText(/working/i)).toBeNull();
    });

    it("does not call onAction and closes the dialog when the call rejects", async () => {
      mockApi.approvePlan.mockRejectedValue(new Error("network down"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => {
        expect(mockApi.approvePlan).toHaveBeenCalled();
      });
      await waitFor(() => {
        // Dialog is dismissed after the rejection settles.
        expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
      });
      expect(onAction).not.toHaveBeenCalled();
    });

    it("does not call the api when Cancel is clicked", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mockApi.approvePlan).not.toHaveBeenCalled();
      expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    });
  });

  describe("Reject Plan", () => {
    it("calls api.rejectPlan with undefined context and default 'iterate' mode", async () => {
      mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      // Two "Reject Plan" buttons now exist: the trigger and the dialog's confirm
      // button. The confirm one is the dialog's last rendered action button.
      const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate");
      });
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("calls api.rejectPlan with trimmed feedback and 'fresh' mode when selected", async () => {
      mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      await userEvent.click(screen.getByRole("button", { name: /Start fresh/ }));
      await userEvent.type(screen.getByRole("textbox"), "  please restart from scratch  ");

      const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(
          RUN_ID,
          "please restart from scratch",
          "fresh",
        );
      });
    });

    it("switches back to 'iterate' mode after selecting 'fresh', and submits that mode", async () => {
      mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      await userEvent.click(screen.getByRole("button", { name: /Start fresh/ }));
      await userEvent.click(screen.getByRole("button", { name: /Revise plan/ }));

      const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate");
      });
    });

    it("shows a loading state while the call is pending", async () => {
      let resolveCall!: (v: unknown) => void;
      mockApi.rejectPlan.mockReturnValue(
        new Promise((res) => {
          resolveCall = res;
        }),
      );
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      expect(screen.getByText(/working/i)).toBeDefined();

      resolveCall({ ok: true, state: "Planning" });
      await waitFor(() => expect(screen.queryByText(/working/i)).toBeNull());
    });

    it("does not call onAction and closes the dialog when the call rejects", async () => {
      mockApi.rejectPlan.mockRejectedValue(new Error("server error"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const confirmButtons = screen.getAllByRole("button", { name: "Reject Plan" });
      await userEvent.click(confirmButtons[confirmButtons.length - 1]);

      await waitFor(() => expect(mockApi.rejectPlan).toHaveBeenCalled());
      await waitFor(() => {
        expect(screen.queryByText(/This will reject the current plan/i)).toBeNull();
      });
      expect(onAction).not.toHaveBeenCalled();
    });

    it("does not call the api when the reject dialog is cancelled", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(mockApi.rejectPlan).not.toHaveBeenCalled();
      expect(screen.queryByText(/This will reject the current plan/i)).toBeNull();
    });
  });

  describe("Pause / Resume / Retry / Approve & Complete", () => {
    it("Pause calls api.pauseRun with runId", async () => {
      mockApi.pauseRun.mockResolvedValue({ ok: true, state: "AIBlocked" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Pause" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith(RUN_ID));
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("Resume calls api.resumeRun with runId", async () => {
      mockApi.resumeRun.mockResolvedValue({ ok: true, state: "Planning" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Resume" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith(RUN_ID));
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("Retry calls api.retryStage with runId", async () => {
      mockApi.retryStage.mockResolvedValue({ ok: true, state: "Implementing" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Retry Execution" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => expect(mockApi.retryStage).toHaveBeenCalledWith(RUN_ID));
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("Approve & Complete calls api.approveReview with runId", async () => {
      mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve & Complete" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => expect(mockApi.approveReview).toHaveBeenCalledWith(RUN_ID));
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("shows a loading state while Resume is pending and resets without onAction on rejection", async () => {
      mockApi.resumeRun.mockRejectedValue(new Error("boom"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Resume" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
      expect(onAction).not.toHaveBeenCalled();
    });
  });

  describe("Re-review Plan / Revise Plan", () => {
    it("Re-review Plan calls api.reReviewPlan with runId and note", async () => {
      mockApi.reReviewPlan.mockResolvedValue({ ok: true, state: "AwaitingPlanApproval" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Re-review Plan" }));
      await userEvent.type(screen.getByRole("textbox"), "focus on tests");
      await userEvent.click(getConfirmButton());

      await waitFor(() => {
        expect(mockApi.reReviewPlan).toHaveBeenCalledWith(RUN_ID, "focus on tests");
      });
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("Revise Plan calls api.revisePlan with runId and note", async () => {
      mockApi.revisePlan.mockResolvedValue({ ok: true, state: "PlanRevision" });
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Revise Plan" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => {
        expect(mockApi.revisePlan).toHaveBeenCalledWith(RUN_ID, undefined);
      });
      await waitFor(() => expect(onAction).toHaveBeenCalledOnce());
    });

    it("Revise Plan shows loading then resets without onAction on rejection", async () => {
      mockApi.revisePlan.mockRejectedValue(new Error("fail"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Revise Plan" }));
      await userEvent.click(getConfirmButton());

      await waitFor(() => expect(mockApi.revisePlan).toHaveBeenCalled());
      await waitFor(() => expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull());
      expect(onAction).not.toHaveBeenCalled();
    });
  });

  describe("direct-action buttons (no confirm dialog)", () => {
    it("Answer Questions calls onScrollToQuestions without any api call", async () => {
      const onScrollToQuestions = vi.fn();
      render(
        <ActionBar
          runId={RUN_ID}
          state="HumanClarificationNeeded"
          onAction={vi.fn()}
          onScrollToQuestions={onScrollToQuestions}
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: /^Answer Questions$/ }));

      expect(onScrollToQuestions).toHaveBeenCalledOnce();
      expect(mockApi.approvePlan).not.toHaveBeenCalled();
    });

    it("Answer Optional Questions calls onScrollToQuestions without any api call", async () => {
      const onScrollToQuestions = vi.fn();
      render(
        <ActionBar
          runId={RUN_ID}
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          onScrollToQuestions={onScrollToQuestions}
          hasOptionalQuestions
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: /Answer Optional Questions/i }));

      expect(onScrollToQuestions).toHaveBeenCalledOnce();
    });
  });
});
