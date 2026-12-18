import { describe, it, expect } from "vitest";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("mockLinearData", () => {
  it("MOCK_ISSUE has the fields LinearIssue contracts require, non-empty", () => {
    expect(MOCK_ISSUE.id).toBeTruthy();
    expect(MOCK_ISSUE.identifier).toBeTruthy();
    expect(MOCK_ISSUE.title.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.description.length).toBeGreaterThan(0);
    expect(MOCK_ISSUE.branchName).toMatch(/^mock\//);
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
    expect(MOCK_ISSUE.labels.length).toBeGreaterThan(0);
    expect(typeof MOCK_ISSUE.priority).toBe("number");
    expect(MOCK_ISSUE.url).toMatch(/^https:\/\//);
  });

  it("MOCK_LINEAR_STATES maps each known key to a distinct, non-empty label", () => {
    const values = Object.values(MOCK_LINEAR_STATES);
    expect(values.length).toBe(5);
    expect(new Set(values).size).toBe(values.length);
    for (const v of values) expect(v.length).toBeGreaterThan(0);
  });
});

describe("mockGitHubData", () => {
  it("MOCK_DIFF is a non-empty unified diff", () => {
    expect(MOCK_DIFF).toContain("diff --git");
    expect(MOCK_DIFF).toContain("@@");
    expect(MOCK_DIFF.length).toBeGreaterThan(0);
  });

  it("MOCK_REPO_CONFIG declares disjoint allowed and protected paths", () => {
    expect(MOCK_REPO_CONFIG.name).toBeTruthy();
    expect(MOCK_REPO_CONFIG.defaultBranch).toBeTruthy();
    expect(MOCK_REPO_CONFIG.allowedPaths.length).toBeGreaterThan(0);
    expect(MOCK_REPO_CONFIG.protectedPaths.length).toBeGreaterThan(0);
    const overlap = MOCK_REPO_CONFIG.allowedPaths.filter((p) =>
      MOCK_REPO_CONFIG.protectedPaths.includes(p),
    );
    expect(overlap).toEqual([]);
  });
});
