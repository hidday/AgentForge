import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// `ConfirmDialog` returns null while `open` is false, so in real usage
// `ActionBar`'s `handleConfirm` can never run while its `dialog` state is
// still null. To exercise that defensive guard clause directly, stub
// `ConfirmDialog` to render its confirm trigger unconditionally.
vi.mock("./ConfirmDialog.tsx", () => ({
  ConfirmDialog: ({ onConfirm }: { onConfirm: (note?: string) => void }) => (
    <button onClick={() => onConfirm()}>mock-confirm</button>
  ),
}));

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

describe("ActionBar handleConfirm guard clause", () => {
  it("no-ops when confirmed while no dialog is open, without calling onAction", async () => {
    const onAction = vi.fn();
    render(<ActionBar runId="run-1" state="Todo" onAction={onAction} />);

    // No action button has been clicked, so ActionBar's internal `dialog`
    // state is still null; invoking the (stubbed, always-rendered) confirm
    // button must hit the `if (!dialog) return;` guard and do nothing.
    await userEvent.click(screen.getByRole("button", { name: "mock-confirm" }));

    expect(onAction).not.toHaveBeenCalled();
    // The real action for this state is still present and usable afterward.
    expect(screen.getByRole("button", { name: "Start Run" })).toBeDefined();
  });
});
