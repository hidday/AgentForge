import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

describe("validateFilePaths", () => {
  it("is valid when every file matches an allowed path and no protected path", () => {
    const result = validateFilePaths(["src/foo.ts", "src/bar.ts"], ["src/"], [".github/"]);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("allows everything when allowedPaths is empty", () => {
    const result = validateFilePaths(["anything/at/all.ts"], [], []);
    expect(result.valid).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("flags a file that matches no allowed path", () => {
    const result = validateFilePaths(["docs/readme.md"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "docs/readme.md" is not in any allowed path']);
  });

  it("flags a file inside a protected path even if also allowed", () => {
    const result = validateFilePaths(["src/.github/workflow.yml"], ["src/"], ["src/.github/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/.github/workflow.yml" is in a protected path']);
  });

  it("can report both violations for the same file", () => {
    const result = validateFilePaths(["secrets/key.pem"], ["src/"], ["secrets/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([
      'File "secrets/key.pem" is not in any allowed path',
      'File "secrets/key.pem" is in a protected path',
    ]);
  });

  it("aggregates violations across multiple files", () => {
    const result = validateFilePaths(
      ["src/ok.ts", "other/bad.ts"],
      ["src/"],
      [],
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "other/bad.ts" is not in any allowed path']);
  });

  it("returns valid with no files changed", () => {
    expect(validateFilePaths([], ["src/"], ["secrets/"])).toEqual({ valid: true, violations: [] });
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

  it("is valid when file count is within the max", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], constraints);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("is invalid and reports the counts when the max is exceeded", () => {
    const result = validateDiffSize(["a.ts", "b.ts", "c.ts"], constraints);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });

  it("is valid with zero files changed", () => {
    expect(validateDiffSize([], constraints)).toEqual({ valid: true, violations: [] });
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when there are no forbidden patterns to check", () => {
    expect(checkForbiddenPatterns("any content here", [])).toEqual({ valid: true, matches: [] });
  });

  it("is valid when content matches none of the patterns", () => {
    const result = checkForbiddenPatterns("clean content", ["TODO", "FIXME"]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("reports a single matching pattern", () => {
    const result = checkForbiddenPatterns("has a TODO left in it", ["TODO"]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["TODO"]);
  });

  it("reports multiple matching patterns while skipping non-matching ones", () => {
    const result = checkForbiddenPatterns(
      "console.log('debug'); // TODO cleanup",
      ["console\\.log", "TODO", "FIXME"],
    );
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["console\\.log", "TODO"]);
  });

  it("supports regex patterns, not just literal strings", () => {
    const result = checkForbiddenPatterns("api_key = 'sk-12345'", ["sk-[0-9]+"]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["sk-[0-9]+"]);
  });
});
