import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted label and active-category styling for an active state", () => {
    render(<StateBadge state="Planning" />);

    const badge = screen.getByText("Planning");
    expect(badge.className).toContain("bg-state-active-bg");
    // The pulsing dot only animates for the "active" category.
    const dot = badge.querySelector("span");
    expect(dot?.className).toContain("animate-pulse-dot");
  });

  it("renders waiting-category styling without the pulse animation", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);

    const badge = screen.getByText("Awaiting Plan Approval");
    expect(badge.className).toContain("bg-state-waiting-bg");
    const dot = badge.querySelector("span");
    expect(dot?.className).not.toContain("animate-pulse-dot");
  });

  it("renders blocked-category styling for AIBlocked", () => {
    render(<StateBadge state="AIBlocked" />);

    // formatStateName inserts a space before every capital letter.
    const badge = screen.getByText("A I Blocked");
    expect(badge.className).toContain("bg-state-blocked-bg");
  });

  it("renders done-category styling for Done", () => {
    render(<StateBadge state="Done" />);

    const badge = screen.getByText("Done");
    expect(badge.className).toContain("bg-state-done-bg");
  });

  it("renders idle-category styling for Todo", () => {
    render(<StateBadge state="Todo" />);

    const badge = screen.getByText("Todo");
    expect(badge.className).toContain("bg-state-idle-bg");
  });

  it("falls back to idle-category styling for an unrecognized state", () => {
    render(<StateBadge state="SomeUnknownState" />);

    const badge = screen.getByText("Some Unknown State");
    expect(badge.className).toContain("bg-state-idle-bg");
  });

  it("merges an additional className onto the badge", () => {
    render(<StateBadge state="Todo" className="custom-class" />);

    const badge = screen.getByText("Todo");
    expect(badge.className).toContain("custom-class");
  });
});
