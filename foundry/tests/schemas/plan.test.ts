import { describe, it, expect } from "vitest";
import { PlanSchema, OpenQuestionSchema } from "../../src/schemas/plan.js";

function validPlan(overrides: Record<string, unknown> = {}) {
  return {
    planVersion: 1,
    summary: "A plan summary.",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step one", description: "Do the thing." }],
    testPlan: "Run the test suite.",
    confidence: 0.8,
    ...overrides,
  };
}

describe("OpenQuestionSchema", () => {
  it("passes through a well-formed object openQuestion", () => {
    const result = OpenQuestionSchema.safeParse({
      id: "q1",
      question: "Should we migrate?",
      requiredForExecution: true,
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data).toEqual({
      id: "q1",
      question: "Should we migrate?",
      requiredForExecution: true,
    });
  });

  it("defaults requiredForExecution to false when missing or invalid", () => {
    const result = OpenQuestionSchema.safeParse({ id: "q1", question: "Q?" });
    expect(result.success).toBe(true);
    expect(result.success && result.data.requiredForExecution).toBe(false);
  });

  it("normalizes a bare string into an OpenQuestion object", () => {
    const result = OpenQuestionSchema.safeParse("Should we use camelCase?");
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.question).toBe("Should we use camelCase?");
      expect(result.data.requiredForExecution).toBe(false);
      expect(result.data.id).toMatch(/^q/);
    }
  });
});

describe("PlanSchema", () => {
  it("parses a fully valid plan", () => {
    const result = PlanSchema.safeParse(validPlan());
    expect(result.success).toBe(true);
  });

  it("normalizes string-form openQuestions within a full plan", () => {
    const result = PlanSchema.safeParse(
      validPlan({ openQuestions: ["Is this the right approach?"] }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.openQuestions).toHaveLength(1);
      expect(result.data.openQuestions[0]?.question).toBe("Is this the right approach?");
      expect(result.data.openQuestions[0]?.requiredForExecution).toBe(false);
    }
  });

  it("accepts a mix of string and object openQuestions", () => {
    const result = PlanSchema.safeParse(
      validPlan({
        openQuestions: [
          "Plain string question",
          { id: "q2", question: "Object question", requiredForExecution: true },
        ],
      }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.openQuestions).toHaveLength(2);
      expect(result.data.openQuestions[0]?.question).toBe("Plain string question");
      expect(result.data.openQuestions[1]?.requiredForExecution).toBe(true);
    }
  });

  it("defaults requirementsTraceability to an empty string when omitted", () => {
    const result = PlanSchema.safeParse(validPlan());
    expect(result.success).toBe(true);
    expect(result.success && result.data.requirementsTraceability).toBe("");
  });

  it("coerces non-string assumptions/risks via FlexString fallbacks", () => {
    const result = PlanSchema.safeParse(
      validPlan({
        assumptions: [{ assumption: "Users are authenticated" }, { unexpected: true }],
        risks: [{ risk: "Data loss" }, { text: "Some risk text" }],
      }),
    );
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.assumptions).toEqual(["Users are authenticated", ""]);
      expect(result.data.risks).toEqual(["Data loss", "Some risk text"]);
    }
  });

  it("fails when confidence is out of range", () => {
    const result = PlanSchema.safeParse(validPlan({ confidence: 1.2 }));
    expect(result.success).toBe(false);
  });

  it("fails when planVersion is not a positive integer", () => {
    const result = PlanSchema.safeParse(validPlan({ planVersion: 0 }));
    expect(result.success).toBe(false);
  });
});
