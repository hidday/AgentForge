import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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

const RUN_ID = "run-123";

/** Finds the confirmation dialog panel by its heading text, then scopes queries to it. */
function dialogPanel(title: string): HTMLElement {
  return screen.getByRole("heading", { name: title }).closest(".rounded-xl") as HTMLElement;
}

function allResolvedByDefault() {
  mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
  mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
  mockApi.reReviewPlan.mockResolvedValue({ ok: true, runId: RUN_ID });
  mockApi.revisePlan.mockResolvedValue({ ok: true, runId: RUN_ID });
  mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
  mockApi.pauseRun.mockResolvedValue({ ok: true });
  mockApi.resumeRun.mockResolvedValue({ ok: true });
  mockApi.retryStage.mockResolvedValue({ ok: true, state: "Planning", retrying: true });
}

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    allResolvedByDefault();
  });

  describe("per-state rendering", () => {
    it("Todo: shows only the 'Start Run' retry action", () => {
      render(<ActionBar runId={RUN_ID} state="Todo" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Start Run" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Approve Plan" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    });

    it("Planning: shows Pause and 'Retry Planning'", () => {
      render(<ActionBar runId={RUN_ID} state="Planning" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Planning" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Approve Plan" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    });

    it("PlanReview: shows Pause and 'Retry Plan Review'", () => {
      render(<ActionBar runId={RUN_ID} state="PlanReview" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Plan Review" })).toBeDefined();
    });

    it("PlanRevision: shows Pause and 'Retry Plan Revision'", () => {
      render(<ActionBar runId={RUN_ID} state="PlanRevision" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Plan Revision" })).toBeDefined();
    });

    it("Implementing: shows Pause and 'Retry Execution'", () => {
      render(<ActionBar runId={RUN_ID} state="Implementing" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Execution" })).toBeDefined();
    });

    it("AIReview: shows Pause and 'Retry Code Review'", () => {
      render(<ActionBar runId={RUN_ID} state="AIReview" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Code Review" })).toBeDefined();
    });

    it("AddressingReview: shows Pause and 'Retry Remediation'", () => {
      render(<ActionBar runId={RUN_ID} state="AddressingReview" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Pause" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Retry Remediation" })).toBeDefined();
    });

    it("AwaitingPlanApproval: shows Approve Plan, Reject Plan, Re-review Plan and Revise Plan but no Pause/Retry", () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Approve Plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Reject Plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Re-review Plan" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Revise Plan" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
      expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
      expect(screen.queryByRole("button", { name: /answer optional questions/i })).toBeNull();
    });

    it("AwaitingPlanApproval with hasOptionalQuestions: also shows 'Answer Optional Questions'", () => {
      render(
        <ActionBar
          runId={RUN_ID}
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          hasOptionalQuestions={true}
        />,
      );

      expect(screen.getByRole("button", { name: /answer optional questions/i })).toBeDefined();
    });

    it("ReadyForHumanReview: shows only 'Approve & Complete'", () => {
      render(<ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Approve & Complete" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Approve Plan" })).toBeNull();
    });

    it("Done: renders nothing", () => {
      const { container } = render(
        <ActionBar runId={RUN_ID} state="Done" onAction={vi.fn()} />,
      );
      expect(container.firstChild).toBeNull();
    });

    it("AIBlocked: shows only Resume", () => {
      render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Resume" })).toBeDefined();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
      expect(screen.queryByRole("button", { name: /answer questions/i })).toBeNull();
    });

    it("HumanClarificationNeeded: shows Resume and 'Answer Questions'", () => {
      render(
        <ActionBar runId={RUN_ID} state="HumanClarificationNeeded" onAction={vi.fn()} />,
      );

      expect(screen.getByRole("button", { name: "Resume" })).toBeDefined();
      expect(screen.getByRole("button", { name: "Answer Questions" })).toBeDefined();
    });

    it("Failed: shows only Resume (no retry button)", () => {
      render(<ActionBar runId={RUN_ID} state="Failed" onAction={vi.fn()} />);

      expect(screen.getByRole("button", { name: "Resume" })).toBeDefined();
      expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
      expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    });

    it("an unrecognized state: renders nothing", () => {
      const { container } = render(
        <ActionBar runId={RUN_ID} state="SomeUnknownState" onAction={vi.fn()} />,
      );
      expect(container.firstChild).toBeNull();
    });
  });

  describe("direct-action buttons (no confirmation)", () => {
    it("'Answer Questions' calls onScrollToQuestions and makes no API call", async () => {
      const onScrollToQuestions = vi.fn();
      render(
        <ActionBar
          runId={RUN_ID}
          state="HumanClarificationNeeded"
          onAction={vi.fn()}
          onScrollToQuestions={onScrollToQuestions}
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Answer Questions" }));
      expect(onScrollToQuestions).toHaveBeenCalledOnce();
      expect(mockApi.resumeRun).not.toHaveBeenCalled();
    });

    it("'Answer Optional Questions' calls onScrollToQuestions", async () => {
      const onScrollToQuestions = vi.fn();
      render(
        <ActionBar
          runId={RUN_ID}
          state="AwaitingPlanApproval"
          onAction={vi.fn()}
          hasOptionalQuestions={true}
          onScrollToQuestions={onScrollToQuestions}
        />,
      );

      await userEvent.click(
        screen.getByRole("button", { name: /answer optional questions/i }),
      );
      expect(onScrollToQuestions).toHaveBeenCalledOnce();
    });
  });

  describe("Approve Plan flow", () => {
    it("opens a confirmation dialog requiring an explicit confirm before calling the API", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));

      // Dialog visible; API not yet called.
      expect(screen.getByText(/This will approve the current plan/)).toBeDefined();
      expect(mockApi.approvePlan).not.toHaveBeenCalled();

      const panel = dialogPanel("Approve Plan");
      const note = within(panel).getByRole("textbox");
      await userEvent.type(note, "watch for flaky tests");
      await userEvent.click(within(panel).getByRole("button", { name: "Approve & Start" }));

      await waitFor(() => {
        expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, "watch for flaky tests");
      });
      expect(onAction).toHaveBeenCalledOnce();
      // Dialog closes afterwards.
      expect(screen.queryByText(/This will approve the current plan/)).toBeNull();
    });

    it("calls the API with an undefined note when no note was entered", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      const panel = dialogPanel("Approve Plan");
      await userEvent.click(within(panel).getByRole("button", { name: "Approve & Start" }));

      await waitFor(() => {
        expect(mockApi.approvePlan).toHaveBeenCalledWith(RUN_ID, undefined);
      });
    });

    it("Cancel closes the dialog without calling the API", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      const panel = dialogPanel("Approve Plan");
      await userEvent.click(within(panel).getByRole("button", { name: /cancel/i }));

      expect(screen.queryByText(/This will approve the current plan/)).toBeNull();
      expect(mockApi.approvePlan).not.toHaveBeenCalled();
    });

    it("shows a loading indicator and disables the confirm button while the request is pending", async () => {
      let resolveFn!: (v: unknown) => void;
      mockApi.approvePlan.mockReturnValue(
        new Promise((res) => {
          resolveFn = res;
        }),
      );
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      const panel = dialogPanel("Approve Plan");
      await userEvent.click(within(panel).getByRole("button", { name: "Approve & Start" }));

      expect(within(panel).getByText(/working/i)).toBeDefined();
      const confirmBtn = within(panel)
        .getAllByRole("button")
        .find((b) => b.textContent?.includes("Working")) as HTMLButtonElement;
      expect(confirmBtn.disabled).toBe(true);

      resolveFn({ ok: true, state: "Implementing" });

      await waitFor(() => {
        expect(onAction).toHaveBeenCalledOnce();
      });
      expect(screen.queryByText(/working/i)).toBeNull();
    });

    it("on API failure, closes the dialog without calling onAction", async () => {
      mockApi.approvePlan.mockRejectedValue(new Error("network error"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve Plan" }));
      const panel = dialogPanel("Approve Plan");
      await userEvent.click(within(panel).getByRole("button", { name: "Approve & Start" }));

      await waitFor(() => {
        expect(screen.queryByText(/This will approve the current plan/)).toBeNull();
      });
      expect(onAction).not.toHaveBeenCalled();
    });
  });

  describe("Reject Plan flow (custom dialog)", () => {
    it("requires confirmation via the custom dialog; defaults to 'iterate' mode with no feedback", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      expect(screen.getByText(/send it back for re-planning/)).toBeDefined();
      expect(mockApi.rejectPlan).not.toHaveBeenCalled();

      const panel = dialogPanel("Reject Plan");
      await userEvent.click(within(panel).getByRole("button", { name: "Reject Plan" }));

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate");
      });
      expect(onAction).toHaveBeenCalledOnce();
    });

    it("passes trimmed feedback text and 'fresh' mode when selected", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const panel = dialogPanel("Reject Plan");

      await userEvent.click(within(panel).getByRole("button", { name: /start fresh/i }));
      const textarea = within(panel).getByPlaceholderText(/describe what should change/i);
      await userEvent.type(textarea, "  needs more detail  ");
      await userEvent.click(within(panel).getByRole("button", { name: "Reject Plan" }));

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, "needs more detail", "fresh");
      });
    });

    it("switching back to 'Revise plan' (iterate) mode after selecting 'Start fresh' submits with 'iterate'", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const panel = dialogPanel("Reject Plan");

      await userEvent.click(within(panel).getByRole("button", { name: /start fresh/i }));
      await userEvent.click(within(panel).getByRole("button", { name: /revise plan/i }));
      await userEvent.click(within(panel).getByRole("button", { name: "Reject Plan" }));

      await waitFor(() => {
        expect(mockApi.rejectPlan).toHaveBeenCalledWith(RUN_ID, undefined, "iterate");
      });
    });

    it("Cancel closes the dialog, resets feedback/mode, and does not call the API", async () => {
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const panel = dialogPanel("Reject Plan");
      const textarea = within(panel).getByPlaceholderText(/describe what should change/i);
      await userEvent.type(textarea, "some feedback");
      await userEvent.click(within(panel).getByRole("button", { name: /cancel/i }));

      expect(screen.queryByText(/send it back for re-planning/)).toBeNull();
      expect(mockApi.rejectPlan).not.toHaveBeenCalled();

      // Reopening shows a blank textarea and the default mode again.
      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const reopenedPanel = dialogPanel("Reject Plan");
      expect(
        (within(reopenedPanel).getByPlaceholderText(/describe what should change/i) as HTMLTextAreaElement)
          .value,
      ).toBe("");
    });

    it("shows a loading indicator and disables both buttons while pending", async () => {
      let resolveFn!: (v: unknown) => void;
      mockApi.rejectPlan.mockReturnValue(
        new Promise((res) => {
          resolveFn = res;
        }),
      );
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const panel = dialogPanel("Reject Plan");
      await userEvent.click(within(panel).getByRole("button", { name: "Reject Plan" }));

      expect(within(panel).getByText(/working/i)).toBeDefined();
      const cancelBtn = within(panel).getByRole("button", { name: /cancel/i }) as HTMLButtonElement;
      expect(cancelBtn.disabled).toBe(true);

      resolveFn({ ok: true, state: "Planning" });
      await waitFor(() => {
        expect(screen.queryByText(/working/i)).toBeNull();
      });
    });

    it("on API failure, closes the dialog without calling onAction", async () => {
      mockApi.rejectPlan.mockRejectedValue(new Error("boom"));
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Reject Plan" }));
      const panel = dialogPanel("Reject Plan");
      await userEvent.click(within(panel).getByRole("button", { name: "Reject Plan" }));

      await waitFor(() => {
        expect(screen.queryByText(/send it back for re-planning/)).toBeNull();
      });
      expect(onAction).not.toHaveBeenCalled();
    });
  });

  describe("Re-review Plan flow", () => {
    it("opens a confirm dialog and calls api.reReviewPlan with the note", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Re-review Plan" }));
      expect(mockApi.reReviewPlan).not.toHaveBeenCalled();

      const panel = dialogPanel("Re-review Plan");
      const note = within(panel).getByRole("textbox");
      await userEvent.type(note, "focus on tests");
      await userEvent.click(within(panel).getByRole("button", { name: "Re-review" }));

      await waitFor(() => {
        expect(mockApi.reReviewPlan).toHaveBeenCalledWith(RUN_ID, "focus on tests");
      });
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  describe("Revise Plan flow", () => {
    it("opens a confirm dialog and calls api.revisePlan with the note", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AwaitingPlanApproval" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Revise Plan" }));
      const panel = dialogPanel("Revise Plan");
      const note = within(panel).getByRole("textbox");
      await userEvent.type(note, "tighten rollout");
      await userEvent.click(within(panel).getByRole("button", { name: "Revise" }));

      await waitFor(() => {
        expect(mockApi.revisePlan).toHaveBeenCalledWith(RUN_ID, "tighten rollout");
      });
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  describe("Approve & Complete flow", () => {
    it("calls api.approveReview with only the runId (no notes field)", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="ReadyForHumanReview" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Approve & Complete" }));
      const panel = dialogPanel("Approve & Complete");
      expect(within(panel).queryByRole("textbox")).toBeNull();
      await userEvent.click(within(panel).getByRole("button", { name: "Complete Run" }));

      await waitFor(() => {
        expect(mockApi.approveReview).toHaveBeenCalledWith(RUN_ID);
      });
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  describe("Pause flow", () => {
    it("requires confirmation before calling api.pauseRun", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="Implementing" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Pause" }));
      expect(mockApi.pauseRun).not.toHaveBeenCalled();

      const panel = dialogPanel("Pause Run");
      await userEvent.click(within(panel).getByRole("button", { name: "Pause" }));

      await waitFor(() => {
        expect(mockApi.pauseRun).toHaveBeenCalledWith(RUN_ID);
      });
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  describe("Resume flow", () => {
    it("requires confirmation before calling api.resumeRun", async () => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state="AIBlocked" onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: "Resume" }));
      expect(mockApi.resumeRun).not.toHaveBeenCalled();

      const panel = dialogPanel("Resume Run");
      await userEvent.click(within(panel).getByRole("button", { name: "Resume" }));

      await waitFor(() => {
        expect(mockApi.resumeRun).toHaveBeenCalledWith(RUN_ID);
      });
      expect(onAction).toHaveBeenCalledOnce();
    });
  });

  describe("Retry flow", () => {
    it.each([
      ["Todo", "Start Run"],
      ["Planning", "Retry Planning"],
      ["PlanRevision", "Retry Plan Revision"],
      ["PlanReview", "Retry Plan Review"],
      ["Implementing", "Retry Execution"],
      ["AIReview", "Retry Code Review"],
      ["AddressingReview", "Retry Remediation"],
    ])("for state=%s, confirming '%s' calls api.retryStage with the runId", async (state, label) => {
      const onAction = vi.fn();
      render(<ActionBar runId={RUN_ID} state={state} onAction={onAction} />);

      await userEvent.click(screen.getByRole("button", { name: label }));
      expect(mockApi.retryStage).not.toHaveBeenCalled();

      const panel = dialogPanel(label);
      await userEvent.click(within(panel).getByRole("button", { name: "Retry" }));

      await waitFor(() => {
        expect(mockApi.retryStage).toHaveBeenCalledWith(RUN_ID);
      });
      expect(onAction).toHaveBeenCalledOnce();
    });

    it("the confirmation dialog description mentions the current stage name", async () => {
      render(<ActionBar runId={RUN_ID} state="Implementing" onAction={vi.fn()} />);

      await userEvent.click(screen.getByRole("button", { name: "Retry Execution" }));
      expect(screen.getByText(/Implementing/)).toBeDefined();
    });
  });
});
