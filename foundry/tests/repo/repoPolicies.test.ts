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
    maxDiffLines: 200,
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

  it("treats an empty allowedPaths list as allowing everything", () => {
    const result = validateFilePaths(["anywhere/file.ts"], [], []);

    expect(result.valid).toBe(true);
    expect(result.violations).toHaveLength(0);
  });

  it("flags a file outside every allowed path", () => {
    const result = validateFilePaths(["other/file.ts"], ["src/"], []);

    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([`File "other/file.ts" is not in any allowed path`]);
  });

  it("flags a file that falls within a protected path even if also allowed", () => {
    const result = validateFilePaths(["src/secrets.env"], ["src/"], ["src/secrets.env"]);

    expect(result.valid).toBe(false);
    expect(result.violations).toContain(`File "src/secrets.env" is in a protected path`);
  });

  it("can report both an allowed-path violation and a protected-path violation for the same file", () => {
    const result = validateFilePaths(["secret/config.ts"], ["src/"], ["secret/"]);

    expect(result.valid).toBe(false);
    expect(result.violations).toHaveLength(2);
  });

  it("returns valid for an empty file list", () => {
    const result = validateFilePaths([], ["src/"], ["secret/"]);

    expect(result).toEqual({ valid: true, violations: [] });
  });
});

describe("validateDiffSize", () => {
  it("is valid when the number of changed files is within the limit", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 5 }));

    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("is valid exactly at the boundary (equal to maxFilesChanged)", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 2 }));

    expect(result.valid).toBe(true);
  });

  it("flags when the number of changed files exceeds the limit", () => {
    const result = validateDiffSize(
      ["a.ts", "b.ts", "c.ts"],
      makeConstraints({ maxFilesChanged: 2 }),
    );

    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when content matches no forbidden pattern", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\(", "process\\.exit"]);

    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("flags content matching a forbidden pattern", () => {
    const result = checkForbiddenPatterns("eval(userInput)", ["eval\\("]);

    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\("]);
  });

  it("reports every distinct forbidden pattern that matches", () => {
    const result = checkForbiddenPatterns(
      "eval(x); process.exit(1);",
      ["eval\\(", "process\\.exit\\("],
    );

    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\(", "process\\.exit\\("]);
  });

  it("returns valid for an empty forbiddenPatterns list", () => {
    const result = checkForbiddenPatterns("anything at all", []);

    expect(result).toEqual({ valid: true, matches: [] });
  });
});
