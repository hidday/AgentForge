import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted state name", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);
    expect(screen.getByText("Awaiting Plan Approval")).toBeDefined();
  });

  it("applies the active pulse animation for active-category states", () => {
    const { container } = render(<StateBadge state="Implementing" />);
    const dot = container.querySelector("span > span")!;
    expect(dot.className).toContain("animate-pulse-dot");
  });

  it("does not apply the pulse animation for non-active states", () => {
    const { container } = render(<StateBadge state="Done" />);
    const dot = container.querySelector("span > span")!;
    expect(dot.className).not.toContain("animate-pulse-dot");
  });

  it("merges a custom className onto the badge", () => {
    const { container } = render(<StateBadge state="Done" className="extra-class" />);
    expect(container.querySelector("span")!.className).toContain("extra-class");
  });

  it("falls back to idle styling for an unknown state", () => {
    render(<StateBadge state="SomethingWeird" />);
    expect(screen.getByText("Something Weird")).toBeDefined();
  });
});
