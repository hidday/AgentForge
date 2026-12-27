import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

function makeConstraints(overrides: Partial<Constraints> = {}): Constraints {
  return {
    requiredChecks: ["lint"],
    maxFilesChanged: 5,
    maxDiffLines: 200,
    forbiddenPatterns: [],
    mustNotTouch: [],
    ...overrides,
  };
}

describe("validateFilePaths", () => {
  it("is valid when every changed file is within an allowed path and not protected", () => {
    const result = validateFilePaths(
      ["src/index.ts", "src/utils/foo.ts"],
      ["src/"],
      [".github/"],
    );
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("flags a file outside the allowed paths", () => {
    const result = validateFilePaths(["config/secrets.yaml"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([
      'File "config/secrets.yaml" is not in any allowed path',
    ]);
  });

  it("treats an empty allowedPaths list as allowing everything", () => {
    const result = validateFilePaths(["anywhere/file.ts"], [], []);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("flags a file that is in a protected path even if also allowed", () => {
    const result = validateFilePaths([".github/workflows/ci.yml"], [".github/"], [".github/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([
      'File ".github/workflows/ci.yml" is in a protected path',
    ]);
  });

  it("can report both an unallowed-path and a protected-path violation for the same file", () => {
    const result = validateFilePaths(["secret/file.ts"], ["src/"], ["secret/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([
      'File "secret/file.ts" is not in any allowed path',
      'File "secret/file.ts" is in a protected path',
    ]);
  });

  it("returns valid for no changed files", () => {
    expect(validateFilePaths([], ["src/"], [])).toEqual({ valid: true, violations: [] });
  });
});

describe("validateDiffSize", () => {
  it("is valid when the number of changed files is within the limit", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 2 }));
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("flags when the number of changed files exceeds the limit", () => {
    const result = validateDiffSize(
      ["a.ts", "b.ts", "c.ts"],
      makeConstraints({ maxFilesChanged: 2 }),
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });

  it("is valid exactly at the boundary (count equal to the max)", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 2 }));
    expect(result.valid).toBe(true);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when content matches no forbidden pattern", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\(", "process\\.exit"]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("reports every forbidden pattern found in the content", () => {
    const result = checkForbiddenPatterns(
      "eval(userInput); process.exit(1);",
      ["eval\\(", "process\\.exit"],
    );
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\(", "process\\.exit"]);
  });

  it("returns valid when there are no forbidden patterns configured", () => {
    expect(checkForbiddenPatterns("anything goes here", [])).toEqual({
      valid: true,
      matches: [],
    });
  });
});
