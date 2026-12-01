import { describe, it, expect } from "vitest";
import { CheckResultSchema, ExecutionReportSchema } from "../../src/schemas/executionReport.js";

describe("CheckResultSchema status normalization", () => {
  it("passes through each known status unchanged", () => {
    for (const status of ["pass", "fail", "skip"]) {
      const result = CheckResultSchema.safeParse({ status, details: "d" });
      expect(result.success).toBe(true);
      expect(result.success && result.data.status).toBe(status);
    }
  });

  it("normalizes an unrecognized status string to 'skip'", () => {
    const result = CheckResultSchema.safeParse({ status: "warn", details: "d" });
    expect(result.success).toBe(true);
    expect(result.success && result.data.status).toBe("skip");
  });
});

describe("ExecutionReportSchema", () => {
  function makeValidReport() {
    return {
      summary: "Did the thing",
      filesChanged: ["src/a.ts"],
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "ok" },
      },
      notes: [],
      prDraftCreated: true,
      score: 0.9,
      scoreRationale: "Good work",
    };
  }

  it("defaults executionVersion to 1 when absent", () => {
    const result = ExecutionReportSchema.safeParse(makeValidReport());
    expect(result.success).toBe(true);
    expect(result.success && result.data.executionVersion).toBe(1);
  });

  it("preserves an explicit executionVersion", () => {
    const result = ExecutionReportSchema.safeParse({ ...makeValidReport(), executionVersion: 3 });
    expect(result.success && result.data.executionVersion).toBe(3);
  });

  it("rejects a score outside [0, 1]", () => {
    expect(ExecutionReportSchema.safeParse({ ...makeValidReport(), score: 1.5 }).success).toBe(
      false,
    );
    expect(ExecutionReportSchema.safeParse({ ...makeValidReport(), score: -0.1 }).success).toBe(
      false,
    );
  });

  it("normalizes an unrecognized nested check status to 'skip'", () => {
    const report = makeValidReport();
    report.checks.tests.status = "flaky";
    const result = ExecutionReportSchema.safeParse(report);
    expect(result.success).toBe(true);
    expect(result.success && result.data.checks.tests.status).toBe("skip");
  });

  it("rejects a report missing the checks object", () => {
    const { checks: _c, ...rest } = makeValidReport();
    expect(ExecutionReportSchema.safeParse(rest).success).toBe(false);
  });
});
