import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

function makeConstraints(overrides: Partial<Constraints> = {}): Constraints {
  return {
    requiredChecks: [],
    maxFilesChanged: 5,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
    ...overrides,
  };
}

describe("validateFilePaths", () => {
  it("is valid when every changed file is within an allowed path and none are protected", () => {
    const result = validateFilePaths(["src/a.ts", "src/b.ts"], ["src/"], []);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("treats an empty allowedPaths list as 'anything is allowed'", () => {
    const result = validateFilePaths(["anywhere/a.ts"], [], []);
    expect(result.valid).toBe(true);
  });

  it("flags a file outside every allowed path", () => {
    const result = validateFilePaths(["other/a.ts"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "other/a.ts" is not in any allowed path']);
  });

  it("flags a file that matches a protected path even if it's also allowed", () => {
    const result = validateFilePaths(["src/secrets.ts"], ["src/"], ["src/secrets.ts"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/secrets.ts" is in a protected path']);
  });

  it("reports both violations when a file is neither allowed nor unprotected", () => {
    const result = validateFilePaths(["infra/x.ts"], ["src/"], ["infra/"]);
    expect(result.violations).toHaveLength(2);
  });
});

describe("validateDiffSize", () => {
  it("is valid when the file count is within the limit", () => {
    expect(validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 2 }))).toEqual({
      valid: true,
      violations: [],
    });
  });

  it("flags when the file count exceeds maxFilesChanged", () => {
    const result = validateDiffSize(["a.ts", "b.ts", "c.ts"], makeConstraints({ maxFilesChanged: 2 }));
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when no forbidden pattern matches the content", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\("]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("reports every forbidden pattern that matches", () => {
    const result = checkForbiddenPatterns("eval(x); console.log(TODO)", ["eval\\(", "TODO"]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\(", "TODO"]);
  });
});
