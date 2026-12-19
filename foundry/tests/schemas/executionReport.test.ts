import { describe, it, expect } from "vitest";
import { ExecutionReportSchema, CheckResultSchema } from "../../src/schemas/executionReport.js";

describe("CheckResultSchema status normalization", () => {
  it.each(["pass", "fail", "skip"] as const)("passes through known status '%s' unchanged", (status) => {
    const result = CheckResultSchema.parse({ status, details: "details" });
    expect(result.status).toBe(status);
  });

  it("falls back to 'skip' for an unrecognized status value", () => {
    const result = CheckResultSchema.parse({ status: "error", details: "unexpected" });
    expect(result.status).toBe("skip");
  });
});

describe("ExecutionReportSchema", () => {
  const base = {
    summary: "Implemented the feature",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "fail", details: "2 failing" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.75,
    scoreRationale: "Mostly done",
  };

  it("defaults executionVersion to 1 when omitted", () => {
    const result = ExecutionReportSchema.parse(base);
    expect(result.executionVersion).toBe(1);
  });

  it("keeps an explicit executionVersion", () => {
    const result = ExecutionReportSchema.parse({ ...base, executionVersion: 3 });
    expect(result.executionVersion).toBe(3);
  });

  it("normalizes an unrecognized nested check status to 'skip'", () => {
    const result = ExecutionReportSchema.parse({
      ...base,
      checks: { ...base.checks, lint: { status: "warn", details: "deprecation warnings" } },
    });
    expect(result.checks.lint.status).toBe("skip");
  });
});
