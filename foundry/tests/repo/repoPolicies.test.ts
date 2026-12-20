import { describe, it, expect } from "vitest";
import {
  validateFilePaths,
  validateDiffSize,
  checkForbiddenPatterns,
} from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

describe("validateFilePaths", () => {
  it("is valid when every file is within an allowed path and none are protected", () => {
    const result = validateFilePaths(["src/a.ts", "src/b.ts"], ["src/"], ["prisma/"]);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("flags a file outside every allowed path", () => {
    const result = validateFilePaths(["scripts/x.ts"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "scripts/x.ts" is not in any allowed path']);
  });

  it("treats an empty allowedPaths list as allowing everything", () => {
    const result = validateFilePaths(["anywhere/x.ts"], [], []);
    expect(result.valid).toBe(true);
  });

  it("flags a file under a protected path even if it is also allowed", () => {
    const result = validateFilePaths(["src/secrets.ts"], ["src/"], ["src/secrets.ts"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/secrets.ts" is in a protected path']);
  });

  it("accumulates both kinds of violations across multiple files", () => {
    // "outside/x.ts" is not allowed (1 violation); "prisma/schema.prisma" is both
    // not in the allowed paths AND protected (2 violations) -> 3 total.
    const result = validateFilePaths(
      ["outside/x.ts", "prisma/schema.prisma"],
      ["src/"],
      ["prisma/"],
    );
    expect(result.valid).toBe(false);
    expect(result.violations).toHaveLength(3);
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

  it("is valid when file count is at the limit", () => {
    expect(validateDiffSize(["a.ts", "b.ts"], constraints)).toEqual({ valid: true, violations: [] });
  });

  it("flags when file count exceeds the limit", () => {
    const result = validateDiffSize(["a.ts", "b.ts", "c.ts"], constraints);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 3 files (max: 2)"]);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when no forbidden pattern matches", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\("]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("flags a matching forbidden pattern", () => {
    const result = checkForbiddenPatterns("eval(userInput)", ["eval\\("]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\("]);
  });

  it("reports every forbidden pattern that matches", () => {
    const result = checkForbiddenPatterns("eval(x); exec(y);", ["eval\\(", "exec\\("]);
    expect(result.matches).toEqual(["eval\\(", "exec\\("]);
  });
});
