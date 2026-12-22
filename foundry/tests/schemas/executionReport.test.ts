import { describe, it, expect } from "vitest";
import { CheckResultSchema, ExecutionReportSchema } from "../../src/schemas/executionReport.js";

function makeValidReport() {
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
    scoreRationale: "Solid implementation.",
  };
}

describe("CheckResultSchema - status normalization", () => {
  it("passes through a known status unchanged", () => {
    const result = CheckResultSchema.parse({ status: "fail", details: "1 failure" });
    expect(result.status).toBe("fail");
  });

  it("normalizes an unrecognized status string to 'skip'", () => {
    const result = CheckResultSchema.parse({ status: "error", details: "crashed" });
    expect(result.status).toBe("skip");
  });
});

describe("ExecutionReportSchema", () => {
  it("parses a fully valid execution report", () => {
    const result = ExecutionReportSchema.safeParse(makeValidReport());
    expect(result.success).toBe(true);
  });

  it("defaults executionVersion to 1 when omitted", () => {
    const report = makeValidReport() as Partial<ReturnType<typeof makeValidReport>>;
    delete report.executionVersion;
    const result = ExecutionReportSchema.parse(report);
    expect(result.executionVersion).toBe(1);
  });

  it("normalizes an unrecognized check status to 'skip' within a full report parse", () => {
    const report = makeValidReport();
    report.checks.tests.status = "flaky" as unknown as "pass";
    const result = ExecutionReportSchema.parse(report);
    expect(result.checks.tests.status).toBe("skip");
  });

  it("rejects a score outside the 0-1 range", () => {
    const report = makeValidReport();
    report.score = 1.5;
    const result = ExecutionReportSchema.safeParse(report);
    expect(result.success).toBe(false);
  });
});
