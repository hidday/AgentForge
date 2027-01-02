import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted state name as its label", () => {
    render(<StateBadge state="PlanReview" />);
    expect(screen.getByText("Plan Review")).toBeDefined();
  });

  it("applies the active pulse animation class only for active-category states", () => {
    const { container: activeContainer } = render(<StateBadge state="Planning" />);
    const activeDot = activeContainer.querySelector("span > span");
    expect(activeDot?.className).toContain("animate-pulse-dot");

    const { container: doneContainer } = render(<StateBadge state="Done" />);
    const doneDot = doneContainer.querySelector("span > span");
    expect(doneDot?.className).not.toContain("animate-pulse-dot");
  });

  it("merges a custom className onto the badge", () => {
    const { container } = render(<StateBadge state="Done" className="my-extra-class" />);
    expect(container.querySelector("span")?.className).toContain("my-extra-class");
  });

  it("falls back to the idle styling for an unrecognized state", () => {
    const { container } = render(<StateBadge state="NotARealState" />);
    expect(container.querySelector("span")?.className).toContain("state-idle");
    expect(screen.getByText("Not A Real State")).toBeDefined();
  });
});
