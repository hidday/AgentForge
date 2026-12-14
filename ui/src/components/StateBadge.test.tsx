import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("formats a PascalCase state into spaced words", () => {
    render(<StateBadge state="HumanClarificationNeeded" />);
    expect(screen.getByText("Human Clarification Needed")).toBeDefined();
  });

  it("renders a single-word state unchanged", () => {
    render(<StateBadge state="Done" />);
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("applies the animated pulse dot only for the 'active' category", () => {
    const { container: activeContainer } = render(<StateBadge state="Implementing" />);
    expect(activeContainer.getElementsByClassName("animate-pulse-dot").length).toBe(1);

    const { container: doneContainer } = render(<StateBadge state="Done" />);
    expect(doneContainer.getElementsByClassName("animate-pulse-dot").length).toBe(0);
  });

  it("uses distinct badge classes per state category", () => {
    const { container: doneContainer } = render(<StateBadge state="Done" />);
    const doneBadge = doneContainer.querySelector("span");
    expect(doneBadge?.className).toContain("bg-state-done-bg");

    const { container: blockedContainer } = render(<StateBadge state="AIBlocked" />);
    const blockedBadge = blockedContainer.querySelector("span");
    expect(blockedBadge?.className).toContain("bg-state-blocked-bg");
  });

  it("falls back to the 'idle' category classes for an unknown state", () => {
    const { container } = render(<StateBadge state="SomeUnknownState" />);
    const badge = container.querySelector("span");
    expect(badge?.className).toContain("bg-state-idle-bg");
    expect(screen.getByText("Some Unknown State")).toBeDefined();
  });

  it("merges a custom className onto the badge", () => {
    const { container } = render(<StateBadge state="Done" className="my-extra-class" />);
    const badge = container.querySelector("span");
    expect(badge?.className).toContain("my-extra-class");
  });
});
