import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

describe("validateFilePaths", () => {
  it("is valid when every file is within an allowed path and no protected path matches", () => {
    const result = validateFilePaths(["src/a.ts", "src/b.ts"], ["src/"], ["src/secrets/"]);

    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("reports a violation when a file is outside every allowed path", () => {
    const result = validateFilePaths(["docs/readme.md"], ["src/"], []);

    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "docs/readme.md" is not in any allowed path']);
  });

  it("treats an empty allowedPaths list as allowing everything", () => {
    const result = validateFilePaths(["anywhere/file.ts"], [], []);

    expect(result.valid).toBe(true);
  });

  it("reports a violation for a file inside a protected path even if it's also allowed", () => {
    const result = validateFilePaths(["src/secrets/key.ts"], ["src/"], ["src/secrets/"]);

    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/secrets/key.ts" is in a protected path']);
  });

  it("can report both an unallowed and protected violation for the same file", () => {
    const result = validateFilePaths(["secrets/key.ts"], ["src/"], ["secrets/"]);

    expect(result.violations).toEqual([
      'File "secrets/key.ts" is not in any allowed path',
      'File "secrets/key.ts" is in a protected path',
    ]);
  });
});

describe("validateDiffSize", () => {
  const constraints: Constraints = {
    requiredChecks: [],
    maxFilesChanged: 2,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };

  it("is valid when the number of changed files is within the limit", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], constraints);

    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("reports a violation when the number of changed files exceeds the limit", () => {
    const result = validateDiffSize(["a.ts", "b.ts", "c.ts"], constraints);

    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when no forbidden pattern matches the content", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["console\\.log"]);

    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("reports every forbidden pattern that matches", () => {
    const result = checkForbiddenPatterns(
      "console.log('debug'); process.env.SECRET_KEY",
      ["console\\.log", "process\\.env\\.SECRET"],
    );

    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["console\\.log", "process\\.env\\.SECRET"]);
  });
});
