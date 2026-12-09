import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted state name with a space before capitals", () => {
    const { getByText } = render(<StateBadge state="AwaitingPlanApproval" />);
    expect(getByText("Awaiting Plan Approval")).toBeTruthy();
  });

  it("applies the active pulse-dot class for an active-category state", () => {
    const { container } = render(<StateBadge state="Planning" />);
    const dot = container.querySelector("span > span");
    expect(dot?.className).toContain("animate-pulse-dot");
  });

  it("does not apply the pulse-dot class for a non-active state", () => {
    const { container } = render(<StateBadge state="Done" />);
    const dot = container.querySelector("span > span");
    expect(dot?.className).not.toContain("animate-pulse-dot");
  });

  it("falls back to the idle category classes for an unknown state", () => {
    const { container } = render(<StateBadge state="SomeUnknownState" />);
    const badge = container.querySelector("span");
    expect(badge?.className).toContain("state-idle");
  });

  it("merges an additional className onto the badge", () => {
    const { container } = render(<StateBadge state="Done" className="custom-class" />);
    const badge = container.querySelector("span");
    expect(badge?.className).toContain("custom-class");
  });
});
