import { describe, it, expect } from "vitest";
import { OpenQuestionSchema, PlanSchema } from "../../src/schemas/plan.js";

function makeValidPlan() {
  return {
    planVersion: 1,
    summary: "Add validation middleware.",
    assumptions: ["Fastify is already set up"],
    openQuestions: [{ id: "q1", question: "Strip or reject unknown fields?", requiredForExecution: false }],
    risks: ["Could break existing clients"],
    steps: [{ id: "s1", title: "Create middleware", description: "Add validateBody/validateQuery" }],
    testPlan: "Add unit tests for the middleware",
    confidence: 0.8,
  };
}

describe("OpenQuestionSchema - normalizing plain-string questions", () => {
  it("accepts a well-formed object question unchanged", () => {
    const result = OpenQuestionSchema.parse({
      id: "q1",
      question: "What auth scheme?",
      requiredForExecution: true,
    });
    expect(result).toEqual({ id: "q1", question: "What auth scheme?", requiredForExecution: true });
  });

  it("transforms a plain-string question into the expected object shape", () => {
    const result = OpenQuestionSchema.parse("Should we support pagination?");
    expect(result.question).toBe("Should we support pagination?");
    expect(result.requiredForExecution).toBe(false);
    expect(typeof result.id).toBe("string");
    expect(result.id.length).toBeGreaterThan(0);
  });

  it("defaults requiredForExecution to false via .catch() when it is malformed", () => {
    const result = OpenQuestionSchema.parse({
      id: "q2",
      question: "Q?",
      requiredForExecution: "yes" as unknown as boolean,
    });
    expect(result.requiredForExecution).toBe(false);
  });
});

describe("PlanSchema", () => {
  it("parses a fully valid plan", () => {
    const result = PlanSchema.safeParse(makeValidPlan());
    expect(result.success).toBe(true);
  });

  it("accepts a mix of string and object openQuestions in the same plan", () => {
    const plan = makeValidPlan();
    plan.openQuestions = [
      "Should validation strip unknown fields?",
      { id: "q2", question: "Rate limiting needed?", requiredForExecution: true },
    ] as unknown as typeof plan.openQuestions;
    const result = PlanSchema.parse(plan);
    expect(result.openQuestions).toHaveLength(2);
    expect(result.openQuestions[0].question).toBe("Should validation strip unknown fields?");
    expect(result.openQuestions[1].requiredForExecution).toBe(true);
  });

  it("defaults requirementsTraceability to an empty string when omitted", () => {
    const plan = makeValidPlan() as Partial<ReturnType<typeof makeValidPlan>>;
    delete plan.requirementsTraceability;
    const result = PlanSchema.parse(plan);
    expect(result.requirementsTraceability).toBe("");
  });

  it("coerces a risk given as { risk: string } into a plain string via FlexString", () => {
    const plan = makeValidPlan();
    plan.risks = [{ risk: "Schema drift" } as unknown as string];
    const result = PlanSchema.parse(plan);
    expect(result.risks).toEqual(["Schema drift"]);
  });

  it("coerces an assumption given as a non-string, non-matching object to an empty string via FlexString's fallback", () => {
    const plan = makeValidPlan();
    plan.assumptions = [{ somethingElse: true } as unknown as string];
    const result = PlanSchema.parse(plan);
    expect(result.assumptions).toEqual([""]);
  });

  it("rejects a confidence value outside 0-1", () => {
    const plan = makeValidPlan();
    plan.confidence = 2;
    const result = PlanSchema.safeParse(plan);
    expect(result.success).toBe(false);
  });
});
