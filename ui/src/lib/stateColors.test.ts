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
    it(`maps ${state} -> ${category}`, () => {
      expect(getStateCategory(state)).toBe(category);
    });
  }

  it("falls back to 'idle' for an unknown state", () => {
    expect(getStateCategory("SomeUnknownState")).toBe("idle");
  });

  it("falls back to 'idle' for an empty string", () => {
    expect(getStateCategory("")).toBe("idle");
  });
});

describe("getStateBadgeClass", () => {
  it("returns the active badge classes for an active-category state", () => {
    expect(getStateBadgeClass("Implementing")).toContain("state-active");
  });

  it("returns the waiting badge classes for a waiting-category state", () => {
    expect(getStateBadgeClass("AwaitingPlanApproval")).toContain("state-waiting");
  });

  it("returns the blocked badge classes for a blocked-category state", () => {
    expect(getStateBadgeClass("AIBlocked")).toContain("state-blocked");
  });

  it("returns the done badge classes for a done-category state", () => {
    expect(getStateBadgeClass("Done")).toContain("state-done");
  });

  it("returns the idle badge classes for an unknown state", () => {
    expect(getStateBadgeClass("Unknown")).toContain("state-idle");
  });
});

describe("getStateDotClass", () => {
  it("returns the active dot class for an active-category state", () => {
    expect(getStateDotClass("Planning")).toBe("bg-state-active");
  });

  it("returns the waiting dot class for a waiting-category state", () => {
    expect(getStateDotClass("ReadyForHumanReview")).toBe("bg-state-waiting");
  });

  it("returns the blocked dot class for a blocked-category state", () => {
    expect(getStateDotClass("AIBlocked")).toBe("bg-state-blocked");
  });

  it("returns the done dot class for a done-category state", () => {
    expect(getStateDotClass("Done")).toBe("bg-state-done");
  });

  it("returns the idle dot class for an unknown state", () => {
    expect(getStateDotClass("Unknown")).toBe("bg-state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts a space before each interior capital letter", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word state unchanged", () => {
    expect(formatStateName("Done")).toBe("Done");
  });

  it("handles consecutive capitals (AIBlocked)", () => {
    expect(formatStateName("AIBlocked")).toBe("A I Blocked");
  });

  it("trims leading/trailing whitespace from the result", () => {
    expect(formatStateName("ReadyForHumanReview")).toBe("Ready For Human Review");
  });

  it("returns an empty string unchanged", () => {
    expect(formatStateName("")).toBe("");
  });
});
