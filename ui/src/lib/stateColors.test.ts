import { describe, it, expect } from "vitest";
import {
  getStateCategory,
  getStateBadgeClass,
  getStateDotClass,
  formatStateName,
} from "./stateColors.ts";

describe("getStateCategory", () => {
  it("maps each known workflow state to its documented category", () => {
    expect(getStateCategory("Todo")).toBe("idle");
    expect(getStateCategory("Planning")).toBe("active");
    expect(getStateCategory("AwaitingPlanApproval")).toBe("waiting");
    expect(getStateCategory("Done")).toBe("done");
    expect(getStateCategory("AIBlocked")).toBe("blocked");
    expect(getStateCategory("HumanClarificationNeeded")).toBe("waiting");
  });

  it("falls back to 'idle' for an unknown state", () => {
    expect(getStateCategory("SomeUnknownState")).toBe("idle");
  });
});

describe("getStateBadgeClass / getStateDotClass", () => {
  it("returns the active-category classes for an active state", () => {
    expect(getStateBadgeClass("Planning")).toContain("state-active");
    expect(getStateDotClass("Planning")).toContain("state-active");
  });

  it("returns the blocked-category classes for a blocked state", () => {
    expect(getStateBadgeClass("AIBlocked")).toContain("state-blocked");
    expect(getStateDotClass("AIBlocked")).toContain("state-blocked");
  });

  it("returns the idle-category classes for an unmapped state (fallback path)", () => {
    expect(getStateBadgeClass("Nonexistent")).toContain("state-idle");
    expect(getStateDotClass("Nonexistent")).toContain("state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts a space before each interior capital letter", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word state unchanged", () => {
    expect(formatStateName("Done")).toBe("Done");
  });

  it("trims any leading space produced by a leading capital", () => {
    expect(formatStateName("AIBlocked")).toBe("A I Blocked");
  });
});
