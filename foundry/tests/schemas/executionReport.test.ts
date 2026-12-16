import { describe, it, expect } from "vitest";
import {
  CheckResultSchema,
  ChecksSchema,
  ExecutionReportSchema,
} from "../../src/schemas/executionReport.js";

describe("CheckResultSchema", () => {
  it.each(["pass", "fail", "skip"] as const)(
    "passes known status %s through unchanged",
    (status) => {
      const result = CheckResultSchema.parse({ status, details: "ran fine" });
      expect(result.status).toBe(status);
    },
  );

  it("normalizes an unrecognized status string to 'skip'", () => {
    const result = CheckResultSchema.parse({ status: "errored", details: "unexpected" });
    expect(result.status).toBe("skip");
  });

  it("rejects a non-string status", () => {
    const result = CheckResultSchema.safeParse({ status: 1, details: "x" });
    expect(result.success).toBe(false);
  });
});

describe("ChecksSchema", () => {
  it("requires lint, typecheck, and tests results", () => {
    const valid = {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "fail", details: "1 failing" },
    };
    expect(ChecksSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects when a required check is missing", () => {
    const missingTests = {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
    };
    expect(ChecksSchema.safeParse(missingTests).success).toBe(false);
  });
});

describe("ExecutionReportSchema", () => {
  const baseChecks = {
    lint: { status: "pass", details: "ok" },
    typecheck: { status: "pass", details: "ok" },
    tests: { status: "pass", details: "ok" },
  };

  it("applies the default executionVersion of 1 when omitted", () => {
    const result = ExecutionReportSchema.parse({
      summary: "did the work",
      filesChanged: ["src/a.ts"],
      checks: baseChecks,
      notes: [],
      prDraftCreated: true,
      score: 0.9,
      scoreRationale: "all checks pass",
    });
    expect(result.executionVersion).toBe(1);
  });

  it("accepts an explicit executionVersion", () => {
    const result = ExecutionReportSchema.parse({
      executionVersion: 3,
      summary: "did the work",
      filesChanged: [],
      checks: baseChecks,
      notes: [],
      prDraftCreated: false,
      score: 0.5,
      scoreRationale: "partial",
    });
    expect(result.executionVersion).toBe(3);
  });

  it.each([-0.1, 1.1])("rejects a score of %d outside the 0-1 range", (score) => {
    const result = ExecutionReportSchema.safeParse({
      summary: "s",
      filesChanged: [],
      checks: baseChecks,
      notes: [],
      prDraftCreated: true,
      score,
      scoreRationale: "r",
    });
    expect(result.success).toBe(false);
  });

  it.each([0, 1])("accepts the score boundary value %d", (score) => {
    const result = ExecutionReportSchema.safeParse({
      summary: "s",
      filesChanged: [],
      checks: baseChecks,
      notes: [],
      prDraftCreated: true,
      score,
      scoreRationale: "r",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a non-positive executionVersion", () => {
    const result = ExecutionReportSchema.safeParse({
      executionVersion: 0,
      summary: "s",
      filesChanged: [],
      checks: baseChecks,
      notes: [],
      prDraftCreated: true,
      score: 0.5,
      scoreRationale: "r",
    });
    expect(result.success).toBe(false);
  });
});
