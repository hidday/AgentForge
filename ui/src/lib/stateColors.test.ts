import { describe, it, expect } from "vitest";
import {
  getStateCategory,
  getStateBadgeClass,
  getStateDotClass,
  formatStateName,
} from "./stateColors.ts";

const EXPECTED_CATEGORIES: Record<string, string> = {
  Todo: "idle",
  Planning: "active",
  PlanReview: "active",
  PlanRevision: "active",
  AwaitingPlanApproval: "waiting",
  Implementing: "active",
  AIReview: "active",
  AddressingReview: "active",
  ReadyForHumanReview: "waiting",
  Done: "done",
  AIBlocked: "blocked",
  HumanClarificationNeeded: "waiting",
};

describe("getStateCategory", () => {
  for (const [state, category] of Object.entries(EXPECTED_CATEGORIES)) {
    it(`maps ${state} to ${category}`, () => {
      expect(getStateCategory(state)).toBe(category);
    });
  }

  it("falls back to 'idle' for an unknown state", () => {
    expect(getStateCategory("SomeUnknownState")).toBe("idle");
  });
});

describe("getStateBadgeClass", () => {
  it("returns the active badge classes for an active state", () => {
    const result = getStateBadgeClass("Planning");
    expect(result).toContain("state-active");
  });

  it("returns the waiting badge classes for a waiting state", () => {
    const result = getStateBadgeClass("AwaitingPlanApproval");
    expect(result).toContain("state-waiting");
  });

  it("returns the blocked badge classes for a blocked state", () => {
    const result = getStateBadgeClass("AIBlocked");
    expect(result).toContain("state-blocked");
  });

  it("returns the done badge classes for a done state", () => {
    const result = getStateBadgeClass("Done");
    expect(result).toContain("state-done");
  });

  it("returns the idle badge classes for an unknown state", () => {
    const result = getStateBadgeClass("SomeUnknownState");
    expect(result).toContain("state-idle");
  });
});

describe("getStateDotClass", () => {
  it("returns the active dot class for an active state", () => {
    expect(getStateDotClass("Implementing")).toBe("bg-state-active");
  });

  it("returns the waiting dot class for a waiting state", () => {
    expect(getStateDotClass("ReadyForHumanReview")).toBe("bg-state-waiting");
  });

  it("returns the blocked dot class for a blocked state", () => {
    expect(getStateDotClass("AIBlocked")).toBe("bg-state-blocked");
  });

  it("returns the done dot class for a done state", () => {
    expect(getStateDotClass("Done")).toBe("bg-state-done");
  });

  it("returns the idle dot class for an unknown state", () => {
    expect(getStateDotClass("SomeUnknownState")).toBe("bg-state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts spaces before interior capital letters", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word state unchanged", () => {
    expect(formatStateName("Done")).toBe("Done");
  });

  it("handles consecutive capitals by spacing each one individually", () => {
    expect(formatStateName("AIBlocked")).toBe("A I Blocked");
  });

  it("trims a leading space produced by a capitalized first letter", () => {
    expect(formatStateName("Todo")).toBe("Todo");
    expect(formatStateName("Todo").startsWith(" ")).toBe(false);
  });
});
