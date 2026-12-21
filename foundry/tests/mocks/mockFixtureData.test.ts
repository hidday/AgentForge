import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("mockGitHubData fixtures", () => {
  it("MOCK_DIFF is a non-empty unified diff", () => {
    expect(typeof MOCK_DIFF).toBe("string");
    expect(MOCK_DIFF.length).toBeGreaterThan(0);
    expect(MOCK_DIFF).toContain("diff --git");
  });

  it("MOCK_REPO_CONFIG has the shape expected by RepoConfig consumers", () => {
    expect(MOCK_REPO_CONFIG).toMatchObject({
      name: expect.any(String),
      defaultBranch: expect.any(String),
      repoPath: expect.any(String),
    });
    expect(Array.isArray(MOCK_REPO_CONFIG.allowedPaths)).toBe(true);
    expect(Array.isArray(MOCK_REPO_CONFIG.protectedPaths)).toBe(true);
    expect(MOCK_REPO_CONFIG.allowedPaths.length).toBeGreaterThan(0);
  });
});

describe("mockLinearData fixtures", () => {
  it("MOCK_ISSUE matches the LinearIssue shape", () => {
    expect(MOCK_ISSUE).toMatchObject({
      id: expect.any(String),
      identifier: expect.any(String),
      title: expect.any(String),
      branchName: expect.any(String),
      description: expect.any(String),
      state: expect.any(String),
      priority: expect.any(Number),
    });
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
  });

  it("MOCK_LINEAR_STATES enumerates the expected workflow states", () => {
    expect(MOCK_LINEAR_STATES).toEqual({
      todo: "Todo",
      inProgress: "In Progress",
      inReview: "In Review",
      done: "Done",
      cancelled: "Cancelled",
    });
  });
});
