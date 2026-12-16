import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("MOCK_DIFF", () => {
  it("is a non-empty unified diff string", () => {
    expect(typeof MOCK_DIFF).toBe("string");
    expect(MOCK_DIFF.length).toBeGreaterThan(0);
  });

  it("contains valid unified-diff headers", () => {
    expect(MOCK_DIFF).toContain("diff --git a/");
    expect(MOCK_DIFF).toContain("+++ b/");
    expect(MOCK_DIFF).toContain("@@");
  });
});

describe("MOCK_REPO_CONFIG", () => {
  it("matches the shape of a repo config with non-empty required fields", () => {
    expect(typeof MOCK_REPO_CONFIG.name).toBe("string");
    expect(MOCK_REPO_CONFIG.name.length).toBeGreaterThan(0);
    expect(typeof MOCK_REPO_CONFIG.defaultBranch).toBe("string");
    expect(typeof MOCK_REPO_CONFIG.repoPath).toBe("string");
    expect(Array.isArray(MOCK_REPO_CONFIG.allowedPaths)).toBe(true);
    expect(MOCK_REPO_CONFIG.allowedPaths.length).toBeGreaterThan(0);
    expect(Array.isArray(MOCK_REPO_CONFIG.protectedPaths)).toBe(true);
    expect(MOCK_REPO_CONFIG.protectedPaths.length).toBeGreaterThan(0);
  });

  it("declares the name in owner/repo form", () => {
    expect(MOCK_REPO_CONFIG.name).toMatch(/^[\w.-]+\/[\w.-]+$/);
  });

  it("does not overlap allowed and protected paths", () => {
    for (const allowed of MOCK_REPO_CONFIG.allowedPaths) {
      expect(MOCK_REPO_CONFIG.protectedPaths).not.toContain(allowed);
    }
  });
});
