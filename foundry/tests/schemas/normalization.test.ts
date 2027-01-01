import { describe, it, expect } from "vitest";
import { PlanSchema, OpenQuestionSchema } from "../../src/schemas/plan.js";
import { CheckResultSchema } from "../../src/schemas/executionReport.js";
import { DispositionItemSchema } from "../../src/schemas/planRevision.js";

describe("OpenQuestionSchema normalization", () => {
  it("passes through an object-shaped question unchanged", () => {
    const result = OpenQuestionSchema.parse({
      id: "q1",
      question: "Need more info?",
      requiredForExecution: true,
    });
    expect(result).toEqual({ id: "q1", question: "Need more info?", requiredForExecution: true });
  });

  it("normalizes a plain string into a question object with requiredForExecution=false", () => {
    const result = OpenQuestionSchema.parse("Should we use OAuth2?");
    expect(result.question).toBe("Should we use OAuth2?");
    expect(result.requiredForExecution).toBe(false);
    expect(typeof result.id).toBe("string");
  });

  it("coerces an invalid requiredForExecution value to false via .catch()", () => {
    const result = OpenQuestionSchema.parse({
      id: "q2",
      question: "x",
      requiredForExecution: "not-a-boolean" as unknown as boolean,
    });
    expect(result.requiredForExecution).toBe(false);
  });
});

describe("PlanSchema FlexString normalization (assumptions/risks)", () => {
  it("accepts plain strings", () => {
    const plan = PlanSchema.parse({
      planVersion: 1,
      summary: "s",
      assumptions: ["a string assumption"],
      openQuestions: [],
      risks: ["a string risk"],
      steps: [],
      testPlan: "t",
      confidence: 0.5,
    });
    expect(plan.assumptions).toEqual(["a string assumption"]);
  });

  it("extracts .description/.text/.risk/.assumption from object-shaped entries", () => {
    const plan = PlanSchema.parse({
      planVersion: 1,
      summary: "s",
      assumptions: [{ assumption: "extracted assumption" }, { description: "extracted via description" }],
      openQuestions: [],
      risks: [{ risk: "extracted risk" }, { text: "extracted via text" }],
      steps: [],
      testPlan: "t",
      confidence: 0.5,
    });
    expect(plan.assumptions).toEqual(["extracted assumption", "extracted via description"]);
    expect(plan.risks).toEqual(["extracted risk", "extracted via text"]);
  });

  it("falls back to an empty string for an unrecognized shape", () => {
    const plan = PlanSchema.parse({
      planVersion: 1,
      summary: "s",
      assumptions: [{ somethingElse: 1 }],
      openQuestions: [],
      risks: [],
      steps: [],
      testPlan: "t",
      confidence: 0.5,
    });
    expect(plan.assumptions).toEqual([""]);
  });

  it("defaults requirementsTraceability to an empty string when omitted", () => {
    const plan = PlanSchema.parse({
      planVersion: 1,
      summary: "s",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [],
      testPlan: "t",
      confidence: 0.5,
    });
    expect(plan.requirementsTraceability).toBe("");
  });
});

describe("CheckResultSchema status normalization", () => {
  it.each(["pass", "fail", "skip"] as const)("passes through a known status %s", (status) => {
    const result = CheckResultSchema.parse({ status, details: "d" });
    expect(result.status).toBe(status);
  });

  it("normalizes an unrecognized status string to 'skip'", () => {
    const result = CheckResultSchema.parse({ status: "unknown-status", details: "d" });
    expect(result.status).toBe("skip");
  });
});

describe("DispositionItemSchema status normalization", () => {
  it("normalizes 'rejected' to 'dismissed'", () => {
    const result = DispositionItemSchema.parse({ findingId: "f1", status: "rejected", rationale: "r" });
    expect(result.status).toBe("dismissed");
  });

  it("passes through 'accepted' unchanged", () => {
    const result = DispositionItemSchema.parse({ findingId: "f1", status: "accepted", rationale: "r" });
    expect(result.status).toBe("accepted");
  });

  it("normalizes an unrecognized synonym like 'partially_accepted' to 'partially_incorporated'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "partially_accepted",
      rationale: "r",
    });
    expect(result.status).toBe("partially_incorporated");
  });
});
