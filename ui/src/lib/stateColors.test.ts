import { describe, it, expect } from "vitest";
import {
  getStateCategory,
  getStateBadgeClass,
  getStateDotClass,
  formatStateName,
} from "./stateColors.ts";

describe("getStateCategory", () => {
  it("maps each known run state to its documented category", () => {
    expect(getStateCategory("Todo")).toBe("idle");
    expect(getStateCategory("Planning")).toBe("active");
    expect(getStateCategory("PlanReview")).toBe("active");
    expect(getStateCategory("PlanRevision")).toBe("active");
    expect(getStateCategory("AwaitingPlanApproval")).toBe("waiting");
    expect(getStateCategory("Implementing")).toBe("active");
    expect(getStateCategory("AIReview")).toBe("active");
    expect(getStateCategory("AddressingReview")).toBe("active");
    expect(getStateCategory("ReadyForHumanReview")).toBe("waiting");
    expect(getStateCategory("Done")).toBe("done");
    expect(getStateCategory("AIBlocked")).toBe("blocked");
    expect(getStateCategory("HumanClarificationNeeded")).toBe("waiting");
  });

  it("falls back to 'idle' for an unrecognized state", () => {
    expect(getStateCategory("SomeFutureState")).toBe("idle");
  });
});

describe("getStateBadgeClass / getStateDotClass", () => {
  it("returns the active badge/dot classes for an active state", () => {
    expect(getStateBadgeClass("Planning")).toContain("state-active");
    expect(getStateDotClass("Planning")).toContain("state-active");
  });

  it("returns the done badge/dot classes for Done", () => {
    expect(getStateBadgeClass("Done")).toContain("state-done");
    expect(getStateDotClass("Done")).toContain("state-done");
  });

  it("returns the blocked badge/dot classes for AIBlocked", () => {
    expect(getStateBadgeClass("AIBlocked")).toContain("state-blocked");
    expect(getStateDotClass("AIBlocked")).toContain("state-blocked");
  });

  it("returns the waiting badge/dot classes for a waiting state", () => {
    expect(getStateBadgeClass("ReadyForHumanReview")).toContain("state-waiting");
    expect(getStateDotClass("ReadyForHumanReview")).toContain("state-waiting");
  });

  it("falls back to the idle classes for an unknown state", () => {
    expect(getStateBadgeClass("Bogus")).toContain("state-idle");
    expect(getStateDotClass("Bogus")).toContain("state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts a space before each internal capital letter", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word state unchanged", () => {
    expect(formatStateName("Done")).toBe("Done");
  });

  it("trims any resulting leading/trailing whitespace", () => {
    expect(formatStateName("AIBlocked")).toBe("AIBlocked".replace(/([A-Z])/g, " $1").trim());
  });
});
