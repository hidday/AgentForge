import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("MOCK_DIFF", () => {
  it("is a non-empty unified diff with standard diff markers", () => {
    expect(typeof MOCK_DIFF).toBe("string");
    expect(MOCK_DIFF).toContain("diff --git");
    expect(MOCK_DIFF).toContain("+++ ");
    expect(MOCK_DIFF).toContain("--- ");
  });
});

describe("MOCK_REPO_CONFIG", () => {
  it("has the shape expected of a repo config", () => {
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
