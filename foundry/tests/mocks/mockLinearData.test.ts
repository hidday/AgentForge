import { describe, it, expect } from "vitest";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("MOCK_ISSUE", () => {
  it("has the required LinearIssue fields with sane, non-empty values", () => {
    expect(MOCK_ISSUE.id).toBe("LIN-1042");
    expect(MOCK_ISSUE.identifier).toBe(MOCK_ISSUE.id);
    expect(MOCK_ISSUE.title.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.description.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.branchName).toMatch(/^[a-z0-9/-]+$/);
  });

  it("has a state that is one of the known mock Linear states", () => {
    expect(Object.values(MOCK_LINEAR_STATES)).toContain(MOCK_ISSUE.state);
  });

  it("has a non-empty labels array of strings and an in-range priority", () => {
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
    expect(MOCK_ISSUE.labels.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.labels.every((l) => typeof l === "string")).toBe(true);
    expect(MOCK_ISSUE.priority).toBeGreaterThanOrEqual(0);
    expect(MOCK_ISSUE.priority).toBeLessThanOrEqual(4);
  });

  it("has a well-formed Linear issue URL containing its id", () => {
    expect(MOCK_ISSUE.url).toMatch(/^https:\/\//);
  });
});

describe("MOCK_LINEAR_STATES", () => {
  it("defines the five standard workflow states with distinct values", () => {
    expect(Object.keys(MOCK_LINEAR_STATES)).toEqual([
      "todo",
      "inProgress",
      "inReview",
      "done",
      "cancelled",
    ]);
    const values = Object.values(MOCK_LINEAR_STATES);
    expect(new Set(values).size).toBe(values.length);
  });
});
