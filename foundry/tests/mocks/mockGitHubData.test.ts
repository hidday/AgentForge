import { describe, it, expect } from "vitest";
import { MOCK_DIFF, MOCK_REPO_CONFIG } from "../../src/mocks/mockGitHubData.js";

describe("MOCK_DIFF", () => {
  it("is a well-formed unified diff touching two files", () => {
    const fileHeaders = MOCK_DIFF.match(/^diff --git a\/(\S+) b\/\1$/gm) ?? [];
    expect(fileHeaders).toHaveLength(2);
    expect(MOCK_DIFF).toContain("src/middleware/validation.ts");
    expect(MOCK_DIFF).toContain("src/routes/users.ts");
  });

  it("has a hunk header and +/- lines for every file section", () => {
    const hunkHeaders = MOCK_DIFF.match(/^@@ .+@@$/gm) ?? [];
    expect(hunkHeaders.length).toBeGreaterThanOrEqual(2);
    expect(MOCK_DIFF).toMatch(/^\+\+\+ /m);
    expect(MOCK_DIFF).toMatch(/^--- /m);
    const addedLines = MOCK_DIFF.split("\n").filter((l) => l.startsWith("+")).length;
    expect(addedLines).toBeGreaterThan(0);
  });
});

describe("MOCK_REPO_CONFIG", () => {
  it("has the required descriptive fields with sane values", () => {
    expect(MOCK_REPO_CONFIG.name).toMatch(/^[\w-]+\/[\w-]+$/);
    expect(MOCK_REPO_CONFIG.defaultBranch).toBe("main");
    expect(MOCK_REPO_CONFIG.repoPath.length).toBeGreaterThan(0);
  });

  it("has non-empty allowedPaths and protectedPaths arrays of strings", () => {
    expect(Array.isArray(MOCK_REPO_CONFIG.allowedPaths)).toBe(true);
    expect(MOCK_REPO_CONFIG.allowedPaths.length).toBeGreaterThan(0);
    expect(MOCK_REPO_CONFIG.allowedPaths.every((p) => typeof p === "string")).toBe(true);

    expect(Array.isArray(MOCK_REPO_CONFIG.protectedPaths)).toBe(true);
    expect(MOCK_REPO_CONFIG.protectedPaths.length).toBeGreaterThan(0);
    expect(MOCK_REPO_CONFIG.protectedPaths.every((p) => typeof p === "string")).toBe(true);
  });

  it("keeps allowedPaths and protectedPaths disjoint", () => {
    const overlap = MOCK_REPO_CONFIG.allowedPaths.filter((p) =>
      MOCK_REPO_CONFIG.protectedPaths.includes(p),
    );
    expect(overlap).toEqual([]);
  });
});
