import { describe, it, expect } from "vitest";
import {
  getStateCategory,
  getStateBadgeClass,
  getStateDotClass,
  formatStateName,
} from "./stateColors";

describe("getStateCategory", () => {
  it.each([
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
  ] as const)("maps %s to %s", (state, category) => {
    expect(getStateCategory(state)).toBe(category);
  });

  it("falls back to 'idle' for an unknown state", () => {
    expect(getStateCategory("SomeUnknownState")).toBe("idle");
  });

  it("falls back to 'idle' for an empty string", () => {
    expect(getStateCategory("")).toBe("idle");
  });
});

describe("getStateBadgeClass", () => {
  it("returns the active badge classes for an active state", () => {
    const cls = getStateBadgeClass("Planning");
    expect(cls).toContain("bg-state-active-bg");
    expect(cls).toContain("text-state-active");
  });

  it("returns the done badge classes for Done", () => {
    expect(getStateBadgeClass("Done")).toContain("bg-state-done-bg");
  });

  it("returns the idle badge classes for an unknown state", () => {
    expect(getStateBadgeClass("Bogus")).toContain("bg-state-idle-bg");
  });
});

describe("getStateDotClass", () => {
  it("returns the blocked dot class for AIBlocked", () => {
    expect(getStateDotClass("AIBlocked")).toBe("bg-state-blocked");
  });

  it("returns the waiting dot class for AwaitingPlanApproval", () => {
    expect(getStateDotClass("AwaitingPlanApproval")).toBe("bg-state-waiting");
  });

  it("returns the idle dot class for an unrecognized state", () => {
    expect(getStateDotClass("Bogus")).toBe("bg-state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts spaces before capital letters", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word, all-lowercase-after-first state alone (besides trim)", () => {
    expect(formatStateName("Todo")).toBe("Todo");
  });

  it("trims any leading space produced by the leading capital", () => {
    expect(formatStateName("Done")).toBe("Done");
    expect(formatStateName("Done").startsWith(" ")).toBe(false);
  });

  it("handles an all-caps acronym-like state by spacing every capital", () => {
    expect(formatStateName("AIBlocked")).toBe("A I Blocked");
  });

  it("returns an empty string unchanged", () => {
    expect(formatStateName("")).toBe("");
  });
});
