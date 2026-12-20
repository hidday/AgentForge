import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("MOCK_DIFF", () => {
  it("is a well-formed unified diff covering multiple files", () => {
    const fileHeaders = MOCK_DIFF.match(/^diff --git a\/(\S+) b\/\1$/gm) ?? [];
    expect(fileHeaders.length).toBeGreaterThanOrEqual(2);
    expect(MOCK_DIFF).toContain("@@ -0,0 +1,45 @@");
  });
});

describe("MOCK_REPO_CONFIG", () => {
  it("defines a repo entry with protected and allowed paths that do not overlap", () => {
    expect(MOCK_REPO_CONFIG.name).toMatch(/^[\w-]+\/[\w-]+$/);
    expect(MOCK_REPO_CONFIG.allowedPaths.length).toBeGreaterThan(0);
    expect(MOCK_REPO_CONFIG.protectedPaths.length).toBeGreaterThan(0);
    for (const allowed of MOCK_REPO_CONFIG.allowedPaths) {
      expect(MOCK_REPO_CONFIG.protectedPaths).not.toContain(allowed);
    }
  });
});
