import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("mockGitHubData", () => {
  it("MOCK_DIFF is a well-formed unified diff touching the expected files", () => {
    expect(MOCK_DIFF).toContain("diff --git a/src/middleware/validation.ts");
    expect(MOCK_DIFF).toContain("diff --git a/src/routes/users.ts");
    expect(MOCK_DIFF).toMatch(/^diff --git/);
  });

  it("MOCK_REPO_CONFIG has non-overlapping allowed and protected paths", () => {
    expect(MOCK_REPO_CONFIG.name).toBe("acme/backend-api");
    expect(MOCK_REPO_CONFIG.allowedPaths).toContain("src/");
    expect(MOCK_REPO_CONFIG.protectedPaths).toContain(".github/");
    const overlap = MOCK_REPO_CONFIG.allowedPaths.filter((p) =>
      (MOCK_REPO_CONFIG.protectedPaths as readonly string[]).includes(p),
    );
    expect(overlap).toEqual([]);
  });
});
