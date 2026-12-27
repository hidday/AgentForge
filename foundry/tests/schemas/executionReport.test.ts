import { describe, it, expect } from "vitest";
import { ExecutionReportSchema, CheckResultSchema } from "../../src/schemas/executionReport.js";

function validReport(overrides: Record<string, unknown> = {}) {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "All checks pass.",
    ...overrides,
  };
}

describe("CheckResultSchema status normalization", () => {
  it("keeps a known status value unchanged", () => {
    const result = CheckResultSchema.safeParse({ status: "fail", details: "1 failing" });
    expect(result.success).toBe(true);
    expect(result.success && result.data.status).toBe("fail");
  });

  it("normalizes an unknown status value to 'skip'", () => {
    const result = CheckResultSchema.safeParse({ status: "error", details: "crashed" });
    expect(result.success).toBe(true);
    expect(result.success && result.data.status).toBe("skip");
  });
});

describe("ExecutionReportSchema", () => {
  it("parses a fully valid execution report", () => {
    const result = ExecutionReportSchema.safeParse(validReport());
    expect(result.success).toBe(true);
  });

  it("defaults executionVersion to 1 when omitted", () => {
    const { executionVersion: _omit, ...rest } = validReport();
    const result = ExecutionReportSchema.safeParse(rest);
    expect(result.success).toBe(true);
    expect(result.success && result.data.executionVersion).toBe(1);
  });

  it("fails when score is out of range", () => {
    const result = ExecutionReportSchema.safeParse(validReport({ score: 1.5 }));
    expect(result.success).toBe(false);
  });

  it("fails when a required field is missing", () => {
    const { summary: _omit, ...rest } = validReport();
    const result = ExecutionReportSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("normalizes an unknown check status nested inside the full report", () => {
    const result = ExecutionReportSchema.safeParse(
      validReport({
        checks: {
          lint: { status: "weird", details: "" },
          typecheck: { status: "pass", details: "" },
          tests: { status: "pass", details: "" },
        },
      }),
    );
    expect(result.success).toBe(true);
    expect(result.success && result.data.checks.lint.status).toBe("skip");
  });
});
