import { describe, it, expect } from "vitest";
import { OpenQuestionSchema, PlanStepSchema, PlanSchema } from "../../src/schemas/plan.js";

describe("OpenQuestionSchema", () => {
  it("passes through a well-formed object unchanged", () => {
    const result = OpenQuestionSchema.safeParse({
      id: "q1",
      question: "Which DB?",
      requiredForExecution: true,
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "q1", question: "Which DB?", requiredForExecution: true });
  });

  it("defaults requiredForExecution to false via .catch() when invalid/missing", () => {
    const result = OpenQuestionSchema.safeParse({ id: "q1", question: "Which DB?" });
    expect(result.success).toBe(true);
    expect(result.success && result.data.requiredForExecution).toBe(false);
  });

  it("normalizes a plain string into an object with a generated id", () => {
    const result = OpenQuestionSchema.safeParse("Which DB should we use?");
    expect(result.success).toBe(true);
    expect(result.success && result.data.question).toBe("Which DB should we use?");
    expect(result.success && result.data.requiredForExecution).toBe(false);
    expect(result.success && result.data.id.startsWith("q")).toBe(true);
  });
});

describe("PlanStepSchema", () => {
  it("accepts a well-formed step", () => {
    expect(
      PlanStepSchema.safeParse({ id: "s1", title: "Step", description: "Do it" }).success,
    ).toBe(true);
  });

  it("rejects a step missing a title", () => {
    expect(PlanStepSchema.safeParse({ id: "s1", description: "Do it" }).success).toBe(false);
  });
});

describe("PlanSchema (FlexString coercion)", () => {
  function makeBasePlan() {
    return {
      planVersion: 1,
      summary: "Plan summary",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [{ id: "s1", title: "Step", description: "Do it" }],
      testPlan: "Run tests",
      confidence: 0.8,
    };
  }

  it("accepts a minimal valid plan and defaults requirementsTraceability to ''", () => {
    const result = PlanSchema.safeParse(makeBasePlan());
    expect(result.success).toBe(true);
    expect(result.success && result.data.requirementsTraceability).toBe("");
  });

  it("accepts plain string risks and assumptions", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      risks: ["Might break billing"],
      assumptions: ["API is stable"],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.risks).toEqual(["Might break billing"]);
  });

  it("coerces a risk given as {risk: string} into a plain string", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      risks: [{ risk: "Rate limiting" }],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.risks).toEqual(["Rate limiting"]);
  });

  it("coerces an assumption given as {assumption: string} into a plain string", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      assumptions: [{ assumption: "DB is Postgres" }],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.assumptions).toEqual(["DB is Postgres"]);
  });

  it("coerces a {description: string} object into a plain string", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      risks: [{ description: "Could regress login" }],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.risks).toEqual(["Could regress login"]);
  });

  it("coerces a {text: string} object into a plain string", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      risks: [{ text: "Could regress billing" }],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.risks).toEqual(["Could regress billing"]);
  });

  it("falls back to an empty string for an unrecognized shape", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      risks: [{ somethingElse: 123 }],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.risks).toEqual([""]);
  });

  it("falls back to an empty string for a non-string, non-object value (e.g. a number)", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      risks: [42],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.risks).toEqual([""]);
  });

  it("normalizes string-form open questions within a full plan", () => {
    const result = PlanSchema.safeParse({
      ...makeBasePlan(),
      openQuestions: ["Which env?", { id: "q2", question: "Naming?", requiredForExecution: true }],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.openQuestions[0].question).toBe("Which env?");
    expect(result.success && result.data.openQuestions[1].id).toBe("q2");
  });

  it("rejects a confidence outside [0, 1]", () => {
    expect(PlanSchema.safeParse({ ...makeBasePlan(), confidence: 1.2 }).success).toBe(false);
  });

  it("rejects a non-positive planVersion", () => {
    expect(PlanSchema.safeParse({ ...makeBasePlan(), planVersion: 0 }).success).toBe(false);
  });
});
