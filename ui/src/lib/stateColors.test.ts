import { describe, it, expect } from "vitest";
import {
  getStateCategory,
  getStateBadgeClass,
  getStateDotClass,
  formatStateName,
} from "./stateColors.ts";

const cases: Array<[string, string]> = [
  ["Todo", "idle"],
  ["Planning", "active"],
  ["PlanReview", "active"],
  ["PlanRevision", "active"],
  ["AwaitingPlanApproval", "waiting"],
  ["Implementing", "active"],
  ["AIReview", "active"],
  ["AddressingReview", "active"],
  ["ReadyForHumanReview", "waiting"],
  ["Done", "done"],
  ["AIBlocked", "blocked"],
  ["HumanClarificationNeeded", "waiting"],
];

describe("getStateCategory", () => {
  it.each(cases)("maps %s to category %s", (state, category) => {
    expect(getStateCategory(state)).toBe(category);
  });

  it("falls back to 'idle' for an unknown state", () => {
    expect(getStateCategory("SomeUnknownState")).toBe("idle");
  });
});

describe("getStateBadgeClass", () => {
  it("returns a badge class rooted at the category for every known state", () => {
    for (const [state] of cases) {
      expect(getStateBadgeClass(state)).toMatch(/^bg-state-/);
    }
  });

  it("falls back to the idle badge class for an unknown state", () => {
    expect(getStateBadgeClass("Unknown")).toBe(
      "bg-state-idle-bg text-state-idle border-state-idle/30",
    );
  });
});

describe("getStateDotClass", () => {
  it("returns a dot class rooted at the category for every known state", () => {
    for (const [state] of cases) {
      expect(getStateDotClass(state)).toMatch(/^bg-state-/);
    }
  });

  it("falls back to the idle dot class for an unknown state", () => {
    expect(getStateDotClass("Unknown")).toBe("bg-state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts a space before each capital letter and trims the leading space", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word state unchanged other than the trim", () => {
    expect(formatStateName("Todo")).toBe("Todo");
  });

  it("splits consecutive capitals from an acronym-like state", () => {
    expect(formatStateName("AIBlocked")).toBe("A I Blocked");
  });
});
