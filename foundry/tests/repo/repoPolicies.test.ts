import { describe, expect, it } from "vitest";
import { checkForbiddenPatterns, validateDiffSize, validateFilePaths } from "../../src/repo/repoPolicies.js";
import type { Constraints } from "../../src/schemas/taskBundle.js";

describe("validateFilePaths", () => {
  it("is valid when every file is within an allowed path and none are protected", () => {
    const result = validateFilePaths(["src/foo.ts", "src/bar.ts"], ["src/"], []);
    expect(result).toEqual({ valid: true, violations: [] });
  });

  it("treats an empty allowedPaths list as allowing everything", () => {
    const result = validateFilePaths(["anywhere/file.ts"], [], []);
    expect(result.valid).toBe(true);
  });

  it("flags a file outside every allowed path", () => {
    const result = validateFilePaths(["other/file.ts"], ["src/"], []);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "other/file.ts" is not in any allowed path']);
  });

  it("flags a file under a protected path even if also allowed", () => {
    const result = validateFilePaths(["src/generated/x.ts"], ["src/"], ["src/generated/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(['File "src/generated/x.ts" is in a protected path']);
  });

  it("can report both violations for the same file", () => {
    const result = validateFilePaths(["other/secret.ts"], ["src/"], ["other/"]);
    expect(result.valid).toBe(false);
    expect(result.violations).toHaveLength(2);
  });
});

describe("validateDiffSize", () => {
  const constraints = { maxFilesChanged: 3 } as Constraints;

  it("is valid when the file count is within the limit", () => {
    expect(validateDiffSize(["a", "b"], constraints)).toEqual({ valid: true, violations: [] });
  });

  it("is valid exactly at the boundary (equal to the max)", () => {
    expect(validateDiffSize(["a", "b", "c"], constraints).valid).toBe(true);
  });

  it("is invalid one over the boundary", () => {
    const result = validateDiffSize(["a", "b", "c", "d"], constraints);
    expect(result.valid).toBe(false);
    expect(result.violations).toEqual(["Changed 4 files (max: 3)"]);
  });
});

describe("checkForbiddenPatterns", () => {
  it("is valid when no forbidden pattern matches", () => {
    const result = checkForbiddenPatterns("const x = 1;", ["eval\\("]);
    expect(result).toEqual({ valid: true, matches: [] });
  });

  it("reports every matching pattern", () => {
    const result = checkForbiddenPatterns("eval(x); process.exit(1);", ["eval\\(", "process\\.exit"]);
    expect(result.valid).toBe(false);
    expect(result.matches).toEqual(["eval\\(", "process\\.exit"]);
  });

  it("treats patterns as regular expressions", () => {
    const result = checkForbiddenPatterns("TODO: fixme later", ["TODO:?\\s*fixme"]);
    expect(result.valid).toBe(false);
  });
});
