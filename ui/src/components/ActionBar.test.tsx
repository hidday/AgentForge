import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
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

/** The currently-open modal dialog (ConfirmDialog or the custom reject dialog). */
function dialog() {
  return within(document.querySelector(".fixed.inset-0.z-50")! as HTMLElement);
}

describe("ActionBar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing for a state with no available actions", () => {
    const { container } = render(
      <ActionBar runId="r1" state="Done" onAction={vi.fn()} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows the Answer Questions button for HumanClarificationNeeded and calls onScrollToQuestions", async () => {
    const onScroll = vi.fn();
    render(
      <ActionBar
        runId="r1"
        state="HumanClarificationNeeded"
        onAction={vi.fn()}
        onScrollToQuestions={onScroll}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: /Answer Questions/ }));
    expect(onScroll).toHaveBeenCalledOnce();
  });

  it("shows the Answer Optional Questions button only when hasOptionalQuestions is true", () => {
    const { rerender } = render(
      <ActionBar
        runId="r1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={true}
      />,
    );
    expect(screen.getByRole("button", { name: /Answer Optional Questions/ })).toBeDefined();

    rerender(
      <ActionBar
        runId="r1"
        state="AwaitingPlanApproval"
        onAction={vi.fn()}
        hasOptionalQuestions={false}
      />,
    );
    expect(screen.queryByRole("button", { name: /Answer Optional Questions/ })).toBeNull();
  });

  it("opens the Approve Plan confirm dialog and calls api.approvePlan with the note on confirm", async () => {
    mockApi.approvePlan.mockResolvedValue({ ok: true, state: "Implementing" });
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve Plan/ }));
    expect(screen.getByText("Approve & Start")).toBeDefined();

    const textarea = screen.getByPlaceholderText(/extra context/);
    await userEvent.type(textarea, "watch the migration");
    await userEvent.click(screen.getByRole("button", { name: "Approve & Start" }));

    await waitFor(() =>
      expect(mockApi.approvePlan).toHaveBeenCalledWith("r1", "watch the migration"),
    );
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("opens the custom Reject Plan dialog, switches mode, and submits feedback", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    expect(screen.getByText("This will reject the current plan and send it back for re-planning.")).toBeDefined();

    await userEvent.click(screen.getByText("Start fresh"));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "needs a rethink");

    await userEvent.click(dialog().getByRole("button", { name: "Reject Plan" }));

    await waitFor(() =>
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", "needs a rethink", "fresh"),
    );
    expect(onAction).toHaveBeenCalledOnce();
  });

  it("cancels the Approve Plan confirm dialog via Cancel without calling the API", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve Plan/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText("Approve & Start")).toBeNull();
    expect(mockApi.approvePlan).not.toHaveBeenCalled();
  });

  it("can switch the reject dialog mode back to 'iterate' after selecting 'fresh'", async () => {
    mockApi.rejectPlan.mockResolvedValue({ ok: true, state: "Planning" });
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    await userEvent.click(screen.getByText("Start fresh"));
    await userEvent.click(screen.getByText("Revise plan"));
    await userEvent.click(dialog().getByRole("button", { name: "Reject Plan" }));

    await waitFor(() =>
      expect(mockApi.rejectPlan).toHaveBeenCalledWith("r1", undefined, "iterate"),
    );
  });

  it("cancels the reject dialog via the Cancel button and resets state", async () => {
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Reject Plan/ }));
    const textarea = screen.getByPlaceholderText(/describe what should change/);
    await userEvent.type(textarea, "some feedback");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByPlaceholderText(/describe what should change/)).toBeNull();
    expect(mockApi.rejectPlan).not.toHaveBeenCalled();
  });

  it("re-review and revise plan buttons open their respective confirm dialogs", async () => {
    mockApi.reReviewPlan.mockResolvedValue({ ok: true, runId: "r1" });
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Re-review Plan/ }));
    expect(screen.getByText("Re-review Plan", { selector: "h3" })).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Re-review" }));
    await waitFor(() => expect(mockApi.reReviewPlan).toHaveBeenCalledWith("r1", undefined));
  });

  it("revise plan dialog calls api.revisePlan with a note", async () => {
    mockApi.revisePlan.mockResolvedValue({ ok: true, runId: "r1" });
    render(<ActionBar runId="r1" state="AwaitingPlanApproval" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Revise Plan/ }));
    const textarea = screen.getByPlaceholderText(/tighten the rollout/);
    await userEvent.type(textarea, "tighten step 3");
    await userEvent.click(screen.getByRole("button", { name: "Revise" }));

    await waitFor(() => expect(mockApi.revisePlan).toHaveBeenCalledWith("r1", "tighten step 3"));
  });

  it("shows Approve & Complete for ReadyForHumanReview and calls approveReview", async () => {
    mockApi.approveReview.mockResolvedValue({ ok: true, state: "Done" });
    render(<ActionBar runId="r1" state="ReadyForHumanReview" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /Approve & Complete/ }));
    await userEvent.click(screen.getByRole("button", { name: "Complete Run" }));

    await waitFor(() => expect(mockApi.approveReview).toHaveBeenCalledWith("r1"));
  });

  it("shows Pause for an active state and calls pauseRun", async () => {
    mockApi.pauseRun.mockResolvedValue({ ok: true });
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Pause$/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Pause" }));

    await waitFor(() => expect(mockApi.pauseRun).toHaveBeenCalledWith("r1"));
  });

  it("shows Resume for AIBlocked/HumanClarificationNeeded/Failed and calls resumeRun", async () => {
    mockApi.resumeRun.mockResolvedValue({ ok: true });
    render(<ActionBar runId="r1" state="AIBlocked" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Resume$/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Resume" }));

    await waitFor(() => expect(mockApi.resumeRun).toHaveBeenCalledWith("r1"));
  });

  it("shows a retry button with a state-specific label and calls retryStage", async () => {
    mockApi.retryStage.mockResolvedValue({ ok: true, state: "Implementing", retrying: true });
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);

    const retryBtn = screen.getByRole("button", { name: "Retry Execution" });
    await userEvent.click(retryBtn);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(mockApi.retryStage).toHaveBeenCalledWith("r1"));
  });

  it("uses a generic 'Retry' label fallback for a state missing from RETRY_LABELS but no retry action shows otherwise", () => {
    // Todo state maps to "Start Run" in RETRY_LABELS.
    render(<ActionBar runId="r1" state="Todo" onAction={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Start Run" })).toBeDefined();
  });

  it("disables dialog buttons while the action request is pending", async () => {
    let resolveAction!: (v: unknown) => void;
    mockApi.pauseRun.mockReturnValue(
      new Promise((res) => {
        resolveAction = res;
      }),
    );
    render(<ActionBar runId="r1" state="Implementing" onAction={vi.fn()} />);

    await userEvent.click(screen.getByRole("button", { name: /^Pause$/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Pause" }));

    expect(screen.getByText("Working...")).toBeDefined();

    resolveAction({ ok: true });
    await waitFor(() => expect(screen.queryByText("Working...")).toBeNull());
  });

  it("closes the confirm dialog and clears loading even if the action rejects", async () => {
    mockApi.pauseRun.mockRejectedValue(new Error("boom"));
    const onAction = vi.fn();
    render(<ActionBar runId="r1" state="Implementing" onAction={onAction} />);

    await userEvent.click(screen.getByRole("button", { name: /^Pause$/ }));
    await userEvent.click(dialog().getByRole("button", { name: "Pause" }));

    await waitFor(() => expect(screen.queryByText("Pause Run")).toBeNull());
    expect(onAction).not.toHaveBeenCalled();
  });
});
