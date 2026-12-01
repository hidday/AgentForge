import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted state name with spaces inserted before capitals", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);
    expect(screen.getByText("Awaiting Plan Approval")).toBeDefined();
  });

  it("applies the active pulse-dot class for active-category states", () => {
    const { container } = render(<StateBadge state="Planning" />);
    const dot = container.querySelector("span > span");
    expect(dot?.className).toContain("animate-pulse-dot");
  });

  it("does not apply the pulse-dot class for non-active states", () => {
    const { container } = render(<StateBadge state="Done" />);
    const dot = container.querySelector("span > span");
    expect(dot?.className).not.toContain("animate-pulse-dot");
  });

  it("falls back to idle styling for an unknown state", () => {
    render(<StateBadge state="SomeUnknownState" className="extra-class" />);
    const badge = screen.getByText("Some Unknown State").closest("span");
    expect(badge?.className).toContain("extra-class");
    expect(badge?.className).toContain("state-idle");
  });
});
