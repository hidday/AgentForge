import { describe, it, expect } from "vitest";
import { OpenQuestionSchema, PlanSchema } from "../../src/schemas/plan.js";

describe("OpenQuestionSchema", () => {
  it("accepts a well-formed object and keeps its fields", () => {
    const result = OpenQuestionSchema.parse({
      id: "q1",
      question: "Which region?",
      requiredForExecution: true,
    });
    expect(result).toEqual({ id: "q1", question: "Which region?", requiredForExecution: true });
  });

  it("defaults requiredForExecution to false when invalid via .catch", () => {
    const result = OpenQuestionSchema.parse({
      id: "q2",
      question: "Any SLAs?",
      requiredForExecution: "not-a-boolean",
    });
    expect(result.requiredForExecution).toBe(false);
  });

  it("normalizes a plain string into the object shape", () => {
    const result = OpenQuestionSchema.parse("What's the deployment target?");
    expect(result.question).toBe("What's the deployment target?");
    expect(result.requiredForExecution).toBe(false);
    expect(result.id).toMatch(/^q/);
  });
});

describe("PlanSchema", () => {
  const basePlan = {
    planVersion: 1,
    summary: "Summary",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step", description: "Do it" }],
    testPlan: "Run tests",
    confidence: 0.8,
  };

  it("parses a minimal valid plan and defaults requirementsTraceability", () => {
    const result = PlanSchema.parse(basePlan);
    expect(result.requirementsTraceability).toBe("");
  });

  it("coerces flexible string fields for assumptions/risks from object shapes", () => {
    const result = PlanSchema.parse({
      ...basePlan,
      assumptions: [{ description: "desc assumption" }, { text: "text assumption" }],
      risks: [{ risk: "risk field" }, { assumption: "assumption field" }, 42],
    });
    expect(result.assumptions).toEqual(["desc assumption", "text assumption"]);
    expect(result.risks).toEqual(["risk field", "assumption field", ""]);
  });

  it("accepts plain string assumptions/risks unchanged", () => {
    const result = PlanSchema.parse({
      ...basePlan,
      assumptions: ["plain assumption"],
      risks: ["plain risk"],
    });
    expect(result.assumptions).toEqual(["plain assumption"]);
    expect(result.risks).toEqual(["plain risk"]);
  });

  it("rejects an out-of-range confidence value", () => {
    expect(() => PlanSchema.parse({ ...basePlan, confidence: 1.5 })).toThrow();
  });
});
