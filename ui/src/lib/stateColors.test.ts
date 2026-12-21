import { describe, it, expect } from "vitest";
import {
  getStateCategory,
  getStateBadgeClass,
  getStateDotClass,
  formatStateName,
} from "./stateColors.ts";

describe("getStateCategory", () => {
  it("maps known states to their category", () => {
    expect(getStateCategory("Todo")).toBe("idle");
    expect(getStateCategory("Planning")).toBe("active");
    expect(getStateCategory("AwaitingPlanApproval")).toBe("waiting");
    expect(getStateCategory("Done")).toBe("done");
    expect(getStateCategory("AIBlocked")).toBe("blocked");
  });

  it("falls back to 'idle' for an unknown state", () => {
    expect(getStateCategory("SomeUnknownState")).toBe("idle");
  });
});

describe("getStateBadgeClass", () => {
  it("returns the badge classes for the state's category", () => {
    expect(getStateBadgeClass("Planning")).toContain("bg-state-active-bg");
  });

  it("falls back to idle classes for unknown states", () => {
    expect(getStateBadgeClass("Bogus")).toContain("bg-state-idle-bg");
  });
});

describe("getStateDotClass", () => {
  it("returns the dot class for the state's category", () => {
    expect(getStateDotClass("Done")).toBe("bg-state-done");
  });

  it("falls back to idle dot class for unknown states", () => {
    expect(getStateDotClass("Bogus")).toBe("bg-state-idle");
  });
});

describe("formatStateName", () => {
  it("inserts spaces before capital letters", () => {
    expect(formatStateName("AwaitingPlanApproval")).toBe("Awaiting Plan Approval");
  });

  it("leaves a single-word state alone (minus leading space trim)", () => {
    expect(formatStateName("Todo")).toBe("Todo");
  });

  it("handles a state with no uppercase letters after the first", () => {
    expect(formatStateName("done")).toBe("done");
  });
});
