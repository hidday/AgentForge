import { describe, it, expect } from "vitest";
import { CheckResultSchema, ExecutionReportSchema } from "../../src/schemas/executionReport.js";

describe("CheckResultSchema status normalization", () => {
  it("keeps a known status (pass/fail/skip) as-is", () => {
    expect(CheckResultSchema.parse({ status: "pass", details: "ok" }).status).toBe("pass");
    expect(CheckResultSchema.parse({ status: "fail", details: "ok" }).status).toBe("fail");
    expect(CheckResultSchema.parse({ status: "skip", details: "ok" }).status).toBe("skip");
  });

  it("falls back to 'skip' for an unrecognized status value", () => {
    expect(CheckResultSchema.parse({ status: "errored", details: "ok" }).status).toBe("skip");
  });
});

describe("ExecutionReportSchema", () => {
  it("defaults executionVersion to 1 when omitted", () => {
    const result = ExecutionReportSchema.parse({
      summary: "Done",
      filesChanged: ["a.ts"],
      checks: {
        lint: { status: "pass", details: "" },
        typecheck: { status: "pass", details: "" },
        tests: { status: "pass", details: "" },
      },
      notes: [],
      prDraftCreated: true,
      score: 0.9,
      scoreRationale: "all checks passed",
    });
    expect(result.executionVersion).toBe(1);
  });

  it("rejects a score outside [0, 1]", () => {
    expect(() =>
      ExecutionReportSchema.parse({
        summary: "Done",
        filesChanged: [],
        checks: {
          lint: { status: "pass", details: "" },
          typecheck: { status: "pass", details: "" },
          tests: { status: "pass", details: "" },
        },
        notes: [],
        prDraftCreated: false,
        score: 1.2,
        scoreRationale: "bad",
      }),
    ).toThrow();
  });
});
