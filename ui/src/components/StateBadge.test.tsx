import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted state name", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);
    expect(screen.getByText("Awaiting Plan Approval")).toBeDefined();
  });

  it("applies the pulse animation class only for active states", () => {
    const { container: active } = render(<StateBadge state="Planning" />);
    const activeDot = active.querySelector("span > span")!;
    expect(activeDot.className).toContain("animate-pulse-dot");

    const { container: idle } = render(<StateBadge state="Todo" />);
    const idleDot = idle.querySelector("span > span")!;
    expect(idleDot.className).not.toContain("animate-pulse-dot");
  });

  it("merges a custom className onto the badge", () => {
    const { container } = render(<StateBadge state="Done" className="my-extra-class" />);
    expect(container.firstElementChild!.className).toContain("my-extra-class");
  });

  it("falls back to idle styling for unknown states", () => {
    render(<StateBadge state="SomeNewState" />);
    expect(screen.getByText("Some New State")).toBeDefined();
  });
});
