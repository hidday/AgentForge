import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StateBadge } from "./StateBadge.tsx";

describe("StateBadge", () => {
  it("renders the formatted state name as text", () => {
    render(<StateBadge state="AwaitingPlanApproval" />);
    expect(screen.getByText("Awaiting Plan Approval")).toBeDefined();
  });

  it("renders a single-word state unchanged", () => {
    render(<StateBadge state="Todo" />);
    expect(screen.getByText("Todo")).toBeDefined();
  });

  it("applies the active badge classes and pulsing dot for an active state", () => {
    render(<StateBadge state="Implementing" />);
    const badge = screen.getByText("Implementing");
    expect(badge.className).toContain("bg-state-active-bg");
    expect(badge.className).toContain("text-state-active");

    const dot = badge.querySelector("span");
    expect(dot).not.toBeNull();
    expect(dot!.className).toContain("bg-state-active");
    expect(dot!.className).toContain("animate-pulse-dot");
  });

  it("applies the waiting badge classes and no pulsing dot for a waiting state", () => {
    render(<StateBadge state="ReadyForHumanReview" />);
    const badge = screen.getByText("Ready For Human Review");
    expect(badge.className).toContain("bg-state-waiting-bg");
    expect(badge.className).toContain("text-state-waiting");

    const dot = badge.querySelector("span");
    expect(dot!.className).toContain("bg-state-waiting");
    expect(dot!.className).not.toContain("animate-pulse-dot");
  });

  it("applies the blocked badge classes and no pulsing dot for a blocked state", () => {
    render(<StateBadge state="AIBlocked" />);
    // formatStateName inserts a space before every capital letter, so
    // adjacent capitals in "AI" are split apart too.
    const badge = screen.getByText("A I Blocked");
    expect(badge.className).toContain("bg-state-blocked-bg");
    expect(badge.className).toContain("text-state-blocked");

    const dot = badge.querySelector("span");
    expect(dot!.className).toContain("bg-state-blocked");
    expect(dot!.className).not.toContain("animate-pulse-dot");
  });

  it("applies the done badge classes and no pulsing dot for a done state", () => {
    render(<StateBadge state="Done" />);
    const badge = screen.getByText("Done");
    expect(badge.className).toContain("bg-state-done-bg");
    expect(badge.className).toContain("text-state-done");

    const dot = badge.querySelector("span");
    expect(dot!.className).toContain("bg-state-done");
    expect(dot!.className).not.toContain("animate-pulse-dot");
  });

  it("applies the idle badge classes and no pulsing dot for an unknown/fallback state", () => {
    render(<StateBadge state="SomethingUnknown" />);
    const badge = screen.getByText("Something Unknown");
    expect(badge.className).toContain("bg-state-idle-bg");
    expect(badge.className).toContain("text-state-idle");

    const dot = badge.querySelector("span");
    expect(dot!.className).toContain("bg-state-idle");
    expect(dot!.className).not.toContain("animate-pulse-dot");
  });

  it("merges a custom className onto the badge element", () => {
    render(<StateBadge state="Todo" className="my-custom-class" />);
    const badge = screen.getByText("Todo");
    expect(badge.className).toContain("my-custom-class");
  });
});
