import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("MOCK_DIFF", () => {
  it("is a well-formed unified diff touching the expected files", () => {
    expect(MOCK_DIFF).toContain("diff --git a/src/middleware/validation.ts");
    expect(MOCK_DIFF).toContain("diff --git a/src/routes/users.ts");
    expect(MOCK_DIFF).toContain("new file mode 100644");
    expect(MOCK_DIFF).toContain("@@ -0,0 +1,45 @@");
  });
});

describe("MOCK_REPO_CONFIG", () => {
  it("has the shape of a repo config with non-empty path lists", () => {
    expect(MOCK_REPO_CONFIG.name).toBe("acme/backend-api");
    expect(MOCK_REPO_CONFIG.defaultBranch).toBe("main");
    expect(MOCK_REPO_CONFIG.repoPath).toBe("./workspace");
    expect(MOCK_REPO_CONFIG.allowedPaths).toEqual(
      expect.arrayContaining(["src/", "tests/", "package.json"]),
    );
    expect(MOCK_REPO_CONFIG.protectedPaths).toEqual(
      expect.arrayContaining([".github/", "infrastructure/", "prisma/migrations/"]),
    );
  });
});
