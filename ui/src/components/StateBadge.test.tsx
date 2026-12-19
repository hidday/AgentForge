import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted label for a known state", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);
    expect(screen.getByText("Awaiting Plan Approval")).toBeDefined();
  });

  it("renders the formatted label for a simple single-word state", () => {
    render(<StateBadge state="Done" />);
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("applies the active category classes (including pulse-dot) for an active state", () => {
    render(<StateBadge state="Implementing" />);
    const label = screen.getByText("Implementing");
    const badge = label.closest("span");
    expect(badge?.className).toContain("bg-state-active-bg");
    const dot = badge?.querySelector("span");
    expect(dot?.className).toContain("bg-state-active");
    expect(dot?.className).toContain("animate-pulse-dot");
  });

  it("applies the blocked category classes for a blocked state", () => {
    render(<StateBadge state="AIBlocked" />);
    // formatStateName inserts a space before every capital letter, so
    // consecutive capitals ("AIBlocked") become "A I Blocked", not "AI Blocked".
    const label = screen.getByText("A I Blocked");
    const badge = label.closest("span");
    expect(badge?.className).toContain("bg-state-blocked-bg");
    const dot = badge?.querySelector("span");
    expect(dot?.className).not.toContain("animate-pulse-dot");
  });

  it("falls back to the idle category for an unknown/unmapped state", () => {
    render(<StateBadge state="Somethingunknown" />);
    const label = screen.getByText("Somethingunknown");
    const badge = label.closest("span");
    expect(badge?.className).toContain("bg-state-idle-bg");
  });

  it("merges a custom className onto the badge", () => {
    render(<StateBadge state="Done" className="my-extra-class" />);
    const label = screen.getByText("Done");
    const badge = label.closest("span");
    expect(badge?.className).toContain("my-extra-class");
  });
});
