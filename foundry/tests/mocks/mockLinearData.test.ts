import { describe, it, expect } from "vitest";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("MOCK_ISSUE", () => {
  it("has the shape of a LinearIssue with consistent id/identifier", () => {
    expect(MOCK_ISSUE.id).toBe(MOCK_ISSUE.identifier);
    expect(typeof MOCK_ISSUE.title).toBe("string");
    expect(typeof MOCK_ISSUE.description).toBe("string");
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
    expect(MOCK_ISSUE.priority).toBeGreaterThanOrEqual(0);
    expect(MOCK_ISSUE.priority).toBeLessThanOrEqual(4);
  });

  it("has a branch name derived in the expected mock/ format", () => {
    expect(MOCK_ISSUE.branchName.startsWith("mock/")).toBe(true);
  });
});

describe("MOCK_LINEAR_STATES", () => {
  it("maps every known workflow phase to a distinct label", () => {
    const values = Object.values(MOCK_LINEAR_STATES);
    expect(new Set(values).size).toBe(values.length);
    expect(MOCK_LINEAR_STATES.todo).toBe("Todo");
    expect(MOCK_LINEAR_STATES.done).toBe("Done");
  });
});
