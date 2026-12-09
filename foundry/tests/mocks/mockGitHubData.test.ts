import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("mock GitHub fixtures", () => {
  it("MOCK_DIFF is a well-formed unified diff with the expected new file header", () => {
    expect(MOCK_DIFF).toContain("diff --git a/src/middleware/validation.ts");
    expect(MOCK_DIFF).toContain("new file mode");
    expect(MOCK_DIFF.split("\n").some((line) => line.startsWith("+++"))).toBe(true);
  });

  it("MOCK_REPO_CONFIG matches the RepoConfig shape used by the executor/review agents", () => {
    expect(MOCK_REPO_CONFIG).toEqual({
      name: "acme/backend-api",
      defaultBranch: "main",
      repoPath: "./workspace",
      allowedPaths: ["src/", "tests/", "package.json"],
      protectedPaths: [".github/", "infrastructure/", "prisma/migrations/"],
    });
  });
});
