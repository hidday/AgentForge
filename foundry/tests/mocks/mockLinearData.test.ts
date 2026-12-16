import { describe, it, expect } from "vitest";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("MOCK_ISSUE", () => {
  it("matches the shape of a LinearIssue with all required fields non-empty", () => {
    expect(typeof MOCK_ISSUE.id).toBe("string");
    expect(MOCK_ISSUE.id.length).toBeGreaterThan(0);
    expect(typeof MOCK_ISSUE.title).toBe("string");
    expect(MOCK_ISSUE.title.length).toBeGreaterThan(0);
    expect(typeof MOCK_ISSUE.description).toBe("string");
    expect(MOCK_ISSUE.description.length).toBeGreaterThan(0);
    expect(typeof MOCK_ISSUE.branchName).toBe("string");
    expect(MOCK_ISSUE.branchName.length).toBeGreaterThan(0);
    expect(typeof MOCK_ISSUE.state).toBe("string");
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
    expect(typeof MOCK_ISSUE.priority).toBe("number");
  });

  it("has an identifier consistent with the id", () => {
    expect(MOCK_ISSUE.identifier).toBe(MOCK_ISSUE.id);
  });

  it("has a priority within the valid 0-4 range used across the schemas", () => {
    expect(MOCK_ISSUE.priority).toBeGreaterThanOrEqual(0);
    expect(MOCK_ISSUE.priority).toBeLessThanOrEqual(4);
  });

  it("has a url that points at the identifier's issue page", () => {
    expect(MOCK_ISSUE.url).toContain(MOCK_ISSUE.identifier);
  });

  it("has a branch name that is git-ref safe (lowercase, no spaces)", () => {
    expect(MOCK_ISSUE.branchName).toMatch(/^[a-z0-9/_-]+$/);
  });
});

describe("MOCK_LINEAR_STATES", () => {
  it("exposes the five lifecycle states used by the mock Linear client", () => {
    expect(MOCK_LINEAR_STATES).toEqual({
      todo: "Todo",
      inProgress: "In Progress",
      inReview: "In Review",
      done: "Done",
      cancelled: "Cancelled",
    });
  });

  it("includes MOCK_ISSUE's own state as one of the known states", () => {
    expect(Object.values(MOCK_LINEAR_STATES)).toContain(MOCK_ISSUE.state);
  });
});
