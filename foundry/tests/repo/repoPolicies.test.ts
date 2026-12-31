import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

describe("validateFilePaths", () => {
  it("is valid when every file is within an allowed path and none are protected", () => {
    const result = validateFilePaths(["src/foo.ts", "src/bar.ts"], ["src/"], []);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("flags a file outside all allowed paths", () => {
    const result = validateFilePaths(["docs/readme.md"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "docs/readme.md" is not in any allowed path']);
  });

  it("flags a file inside a protected path even if it is also allowed", () => {
    const result = validateFilePaths(["src/secrets.ts"], ["src/"], ["src/secrets.ts"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/secrets.ts" is in a protected path']);
  });

  it("treats an empty allowedPaths list as allowing any path", () => {
    const result = validateFilePaths(["anywhere/file.ts"], [], []);
    expect(result.valid).toBe(true);
  });

  it("can report both an allowed-path violation and a protected-path violation for the same file", () => {
    const result = validateFilePaths(["secret/file.ts"], ["src/"], ["secret/"]);
    expect(result.violations).toHaveLength(2);
    expect(result.valid).toBe(false);
  });
});

describe("validateDiffSize", () => {
  function constraints(overrides: Partial<Constraints> = {}): Constraints {
    return {
      requiredChecks: [],
      maxFilesChanged: 5,
      maxDiffLines: 200,
      forbiddenPatterns: [],
      mustNotTouch: [],
      ...overrides,
    };
  }

  it("is valid when filesChanged is within maxFilesChanged", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], constraints({ maxFilesChanged: 5 }));
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("is valid exactly at the boundary", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], constraints({ maxFilesChanged: 2 }));
    expect(result.valid).toBe(true);
  });

  it("flags exceeding maxFilesChanged with a descriptive violation", () => {
    const result = validateDiffSize(
      ["a.ts", "b.ts", "c.ts"],
      constraints({ maxFilesChanged: 2 }),
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when no forbidden pattern matches the content", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["TODO", "FIXME"]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("reports every forbidden pattern that matches, as regexes", () => {
    const result = checkForbiddenPatterns("console.log('debug'); // TODO fix this", [
      "console\\.log",
      "TODO",
      "FIXME",
    ]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["console\\.log", "TODO"]);
  });

  it("treats patterns as regular expressions, not literal strings", () => {
    const result = checkForbiddenPatterns("value = 42", ["\\d+"]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["\\d+"]);
  });

  it("returns valid for an empty forbiddenPatterns list", () => {
    const result = checkForbiddenPatterns("anything at all", []);
    expect(result).toEqual({ valid: true, matches: [] });
  });
});
