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
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
    ...overrides,
  };
}

describe("validateFilePaths", () => {
  it("is valid when allowedPaths is empty (no restriction) and no protected paths match", () => {
    const result = validateFilePaths(["src/a.ts", "src/b.ts"], [], []);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("is valid when every file is within an allowed path", () => {
    const result = validateFilePaths(["src/a.ts", "tests/a.test.ts"], ["src/", "tests/"], []);
    expect(result.valid).toBe(true);
    expect(result.violations).toEqual([]);
  });

  it("flags a file outside every allowed path", () => {
    const result = validateFilePaths(["scripts/evil.sh"], ["src/", "tests/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([`File "scripts/evil.sh" is not in any allowed path`]);
  });

  it("flags a file inside a protected path even when it is also allowed", () => {
    const result = validateFilePaths(["src/secrets.ts"], ["src/"], ["src/secrets.ts"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([`File "src/secrets.ts" is in a protected path`]);
  });

  it("reports both violations for a file that is neither allowed nor excluded from protection", () => {
    const result = validateFilePaths(["protected/x.ts"], ["src/"], ["protected/"]);
    expect(result.violations).toHaveLength(2);
    expect(result.violations).toContain(`File "protected/x.ts" is not in any allowed path`);
    expect(result.violations).toContain(`File "protected/x.ts" is in a protected path`);
  });

  it("returns valid:true for an empty file list", () => {
    const result = validateFilePaths([], ["src/"], ["protected/"]);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("checks multiple files independently, collecting violations only for bad ones", () => {
    const result = validateFilePaths(
      ["src/good.ts", "outside/bad.ts"],
      ["src/"],
      [],
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual([`File "outside/bad.ts" is not in any allowed path`]);
  });
});

describe("validateDiffSize", () => {
  it("is valid when filesChanged is within maxFilesChanged", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 5 }));
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("is valid at the exact boundary (filesChanged === maxFilesChanged)", () => {
    const result = validateDiffSize(["a.ts", "b.ts"], makeConstraints({ maxFilesChanged: 2 }));
    expect(result.valid).toBe(true);
  });

  it("flags a violation when filesChanged exceeds maxFilesChanged by one", () => {
    const result = validateDiffSize(
      ["a.ts", "b.ts", "c.ts"],
      makeConstraints({ maxFilesChanged: 2 }),
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });

  it("is valid for an empty file list regardless of constraint", () => {
    const result = validateDiffSize([], makeConstraints({ maxFilesChanged: 1 }));
    expect(result.valid).toBe(true);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when content matches none of the forbidden patterns", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\(", "process\\.exit"]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("flags a match for a literal forbidden pattern", () => {
    const result = checkForbiddenPatterns("eval('danger')", ["eval\\("]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\("]);
  });

  it("collects every pattern that matches, not just the first", () => {
    const result = checkForbiddenPatterns(
      "eval('x'); process.exit(1);",
      ["eval\\(", "process\\.exit"],
    );
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\(", "process\\.exit"]);
  });

  it("supports full regex patterns, not just literal substrings", () => {
    const result = checkForbiddenPatterns("API_KEY=sk-12345", ["API_KEY\\s*=\\s*\\S+"]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["API_KEY\\s*=\\s*\\S+"]);
  });

  it("is valid when the forbidden pattern list is empty", () => {
    const result = checkForbiddenPatterns("anything at all", []);
    expect(result).toEqual({ valid: true, matches: [] });
  });
});
