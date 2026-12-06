import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  CheckResultSchema,
  ChecksSchema,
  ExecutionReportSchema,
} from "../../src/schemas/executionReport.js";

function validCheckResult() {
  return { status: "pass", details: "No lint errors found" };
}

function validChecks() {
  return {
    lint: validCheckResult(),
    typecheck: { status: "pass", details: "No type errors" },
    tests: { status: "fail", details: "2 tests failed" },
  };
}

function validReport() {
  return {
    executionVersion: 1,
    summary: "Implemented the change",
    filesChanged: ["src/foo.ts"],
    checks: validChecks(),
    notes: ["note one"],
    prDraftCreated: true,
    score: 0.8,
    scoreRationale: "Checks pass and plan fully implemented",
  };
}

describe("CheckResultSchema", () => {
  it("passes through each known status unchanged", () => {
    expect(CheckResultSchema.parse({ status: "pass", details: "d" }).status).toBe("pass");
    expect(CheckResultSchema.parse({ status: "fail", details: "d" }).status).toBe("fail");
    expect(CheckResultSchema.parse({ status: "skip", details: "d" }).status).toBe("skip");
  });

  it("falls back to 'skip' for an unrecognized status string", () => {
    const result = CheckResultSchema.parse({ status: "unknown", details: "weird value" });
    expect(result.status).toBe("skip");
  });

  it("falls back to 'skip' for an empty status string", () => {
    const result = CheckResultSchema.parse({ status: "", details: "d" });
    expect(result.status).toBe("skip");
  });

  it("rejects a non-string status", () => {
    expect(() => CheckResultSchema.parse({ status: 1, details: "d" })).toThrow(z.ZodError);
  });

  it("rejects when details is missing", () => {
    expect(() => CheckResultSchema.parse({ status: "pass" })).toThrow(z.ZodError);
  });
});

describe("ChecksSchema", () => {
  it("parses a full set of checks, normalizing an unrecognized status", () => {
    const result = ChecksSchema.parse({
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "weird", details: "ok" },
      tests: { status: "fail", details: "ok" },
    });
    expect(result.typecheck.status).toBe("skip");
  });

  it("throws when a required check is missing", () => {
    const input = validChecks() as Record<string, unknown>;
    delete input.tests;
    expect(() => ChecksSchema.parse(input)).toThrow(z.ZodError);
  });
});

describe("ExecutionReportSchema", () => {
  it("parses a fully valid report", () => {
    const input = validReport();
    const result = ExecutionReportSchema.parse(input);
    expect(result).toEqual(input);
  });

  it("defaults executionVersion to 1 when omitted", () => {
    const input = validReport() as Record<string, unknown>;
    delete input.executionVersion;
    const result = ExecutionReportSchema.parse(input);
    expect(result.executionVersion).toBe(1);
  });

  it("rejects a non-positive executionVersion", () => {
    expect(() => ExecutionReportSchema.parse({ ...validReport(), executionVersion: 0 })).toThrow(
      z.ZodError,
    );
  });

  it("rejects a score below the minimum boundary", () => {
    expect(() => ExecutionReportSchema.parse({ ...validReport(), score: -0.01 })).toThrow(
      z.ZodError,
    );
  });

  it("rejects a score above the maximum boundary", () => {
    expect(() => ExecutionReportSchema.parse({ ...validReport(), score: 1.01 })).toThrow(
      z.ZodError,
    );
  });

  it("accepts score at the boundaries (0 and 1)", () => {
    expect(ExecutionReportSchema.parse({ ...validReport(), score: 0 }).score).toBe(0);
    expect(ExecutionReportSchema.parse({ ...validReport(), score: 1 }).score).toBe(1);
  });

  it("throws a ZodError when filesChanged is not an array of strings", () => {
    expect(() =>
      ExecutionReportSchema.parse({ ...validReport(), filesChanged: "src/foo.ts" }),
    ).toThrow(z.ZodError);
  });
});
