import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";
import { MOCK_ISSUE, MOCK_LINEAR_STATES } from "../../src/mocks/mockLinearData.js";

describe("mockGitHubData fixtures", () => {
  it("MOCK_DIFF is a well-formed unified diff touching at least one file", () => {
    expect(MOCK_DIFF).toContain("diff --git a/");
    expect(MOCK_DIFF).toContain("@@");
  });

  it("MOCK_REPO_CONFIG has the shape expected by RepoEntry consumers", () => {
    expect(typeof MOCK_REPO_CONFIG.name).toBe("string");
    expect(MOCK_REPO_CONFIG.name.length).toBeGreaterThan(0);
    expect(Array.isArray(MOCK_REPO_CONFIG.allowedPaths)).toBe(true);
    expect(Array.isArray(MOCK_REPO_CONFIG.protectedPaths)).toBe(true);
  });
});

describe("mockLinearData fixtures", () => {
  it("MOCK_ISSUE matches the LinearIssue shape (id, title, labels, priority)", () => {
    expect(typeof MOCK_ISSUE.id).toBe("string");
    expect(MOCK_ISSUE.id.length).toBeGreaterThan(0);
    expect(typeof MOCK_ISSUE.title).toBe("string");
    expect(Array.isArray(MOCK_ISSUE.labels)).toBe(true);
    expect(typeof MOCK_ISSUE.priority).toBe("number");
    expect(MOCK_ISSUE.description).toContain("Problem");
  });

  it("MOCK_LINEAR_STATES enumerates the five lifecycle states used by the mock client", () => {
    expect(Object.keys(MOCK_LINEAR_STATES).sort()).toEqual(
      ["cancelled", "done", "inProgress", "inReview", "todo"].sort(),
    );
    expect(MOCK_LINEAR_STATES.todo).toBe("Todo");
    expect(MOCK_LINEAR_STATES.done).toBe("Done");
  });
});
