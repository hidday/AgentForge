import { describe, it, expect } from "vitest";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("mock Linear fixtures", () => {
  it("MOCK_ISSUE has the fields a LinearIssue consumer relies on", () => {
    expect(MOCK_ISSUE.id).toBe("LIN-1042");
    expect(MOCK_ISSUE.identifier).toBe("LIN-1042");
    expect(MOCK_ISSUE.branchName).toMatch(/^mock\//);
    expect(MOCK_ISSUE.labels).toContain("validation");
    expect(MOCK_ISSUE.description).toContain("Acceptance Criteria");
  });

  it("MOCK_LINEAR_STATES enumerates the workflow states used by LinearSyncService", () => {
    expect(MOCK_LINEAR_STATES).toEqual({
      todo: "Todo",
      inProgress: "In Progress",
      inReview: "In Review",
      done: "Done",
      cancelled: "Cancelled",
    });
  });
});
