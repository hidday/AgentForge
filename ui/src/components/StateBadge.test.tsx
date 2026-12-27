import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted label for a known active state", () => {
    render(<StateBadge state="Planning" />);
    expect(screen.getByText("Planning")).toBeDefined();
  });

  it("renders a spaced label for a known multi-word state", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);
    expect(screen.getByText("Awaiting Plan Approval")).toBeDefined();
  });

  it("applies the active category classes (including pulse dot) for an active state", () => {
    const { container } = render(<StateBadge state="Implementing" />);
    const badge = screen.getByText("Implementing").closest("span");
    expect(badge?.className).toContain("bg-state-active-bg");

    const dot = container.querySelector("span > span");
    expect(dot?.className).toContain("bg-state-active");
    expect(dot?.className).toContain("animate-pulse-dot");
  });

  it("applies the done category classes without the pulse dot for a done state", () => {
    const { container } = render(<StateBadge state="Done" />);
    const badge = screen.getByText("Done").closest("span");
    expect(badge?.className).toContain("bg-state-done-bg");

    const dot = container.querySelector("span > span");
    expect(dot?.className).toContain("bg-state-done");
    expect(dot?.className).not.toContain("animate-pulse-dot");
  });

  it("falls back to the idle category for an unknown state", () => {
    render(<StateBadge state="SomeUnknownState" />);
    const badge = screen.getByText("Some Unknown State").closest("span");
    expect(badge?.className).toContain("bg-state-idle-bg");
  });

  it("merges an additional className onto the badge", () => {
    render(<StateBadge state="Todo" className="custom-class" />);
    const badge = screen.getByText("Todo").closest("span");
    expect(badge?.className).toContain("custom-class");
  });
});
