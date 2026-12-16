import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

describe("validateFilePaths", () => {
  it("is valid when every file is within an allowed path and none are protected", () => {
    const result = validateFilePaths(["src/a.ts", "src/b.ts"], ["src/"], [".github/"]);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("treats an empty allowedPaths list as 'allow everything'", () => {
    const result = validateFilePaths(["anywhere/file.ts"], [], []);
    expect(result.valid).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("flags a file outside every allowed path", () => {
    const result = validateFilePaths(["docs/readme.md"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "docs/readme.md" is not in any allowed path']);
  });

  it("flags a file inside a protected path even if also allowed", () => {
    const result = validateFilePaths(["src/migrations/001.sql"], ["src/"], ["src/migrations/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/migrations/001.sql" is in a protected path']);
  });

  it("reports both violations for a file that is neither allowed nor protected-safe", () => {
    const result = validateFilePaths(
      ["prisma/migrations/001.sql"],
      ["src/"],
      ["prisma/migrations/"],
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([
      'File "prisma/migrations/001.sql" is not in any allowed path',
      'File "prisma/migrations/001.sql" is in a protected path',
    ]);
  });

  it("returns valid for an empty file list", () => {
    expect(validateFilePaths([], ["src/"], [])).toEqual({ valid: true, violations: [] });
  });
});

describe("validateDiffSize", () => {
  const constraints: Constraints = {
    requiredChecks: [],
    maxFilesChanged: 2,
    maxDiffLines: 100,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };

  it("is valid when the file count is within the limit", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], constraints);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("flags a diff that exceeds maxFilesChanged", () => {
    const result = validateDiffSize(["a.ts", "b.ts", "c.ts"], constraints);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });

  it("is valid for an empty changeset", () => {
    expect(validateDiffSize([], constraints)).toEqual({ valid: true, violations: [] });
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when no forbidden pattern matches", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\("]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("flags content containing a forbidden pattern", () => {
    const result = checkForbiddenPatterns("eval(userInput)", ["eval\\("]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\("]);
  });

  it("collects every forbidden pattern that matches", () => {
    const result = checkForbiddenPatterns("eval(x); process.env.SECRET", [
      "eval\\(",
      "process\\.env\\.SECRET",
      "not-present",
    ]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\(", "process\\.env\\.SECRET"]);
  });

  it("is valid when the pattern list is empty", () => {
    expect(checkForbiddenPatterns("anything at all", [])).toEqual({ valid: true, matches: [] });
  });
});
