import { describe, it, expect } from "vitest";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("MOCK_ISSUE", () => {
  it("conforms to the LinearIssue shape with non-empty required fields", () => {
    expect(MOCK_ISSUE.id).toMatch(/^LIN-\d+$/);
    expect(MOCK_ISSUE.title.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.description.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.branchName.length).toBeGreaterThan(0);
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
    expect(MOCK_ISSUE.priority).toBeGreaterThanOrEqual(0);
  });
});

describe("MOCK_LINEAR_STATES", () => {
  it("defines a distinct state name for every workflow stage", () => {
    const values = Object.values(MOCK_LINEAR_STATES);
    expect(new Set(values).size).toBe(values.length);
    expect(MOCK_LINEAR_STATES.done).toBe("Done");
    expect(MOCK_LINEAR_STATES.cancelled).toBe("Cancelled");
  });
});
