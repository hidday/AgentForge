import { describe, it, expect } from "vitest";
import { PlanSchema, OpenQuestionSchema } from "../../src/schemas/plan.js";

describe("OpenQuestionSchema", () => {
  it("accepts the structured object form as-is", () => {
    const result = OpenQuestionSchema.parse({
      id: "q1",
      question: "Should we do X?",
      requiredForExecution: true,
    });
    expect(result).toEqual({ id: "q1", question: "Should we do X?", requiredForExecution: true });
  });

  it("defaults requiredForExecution to false when it fails validation", () => {
    const result = OpenQuestionSchema.parse({
      id: "q1",
      question: "Should we do X?",
      requiredForExecution: "not-a-boolean",
    });
    expect(result.requiredForExecution).toBe(false);
  });

  it("normalizes a plain string into the structured shape", () => {
    const result = OpenQuestionSchema.parse("What should happen on failure?");
    expect(result).toEqual({
      id: "q1",
      question: "What should happen on failure?",
      requiredForExecution: false,
    });
  });
});

describe("PlanSchema", () => {
  const basePlan = {
    planVersion: 1,
    summary: "Do the thing",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "desc" }],
    testPlan: "Run tests",
    confidence: 0.8,
  };

  it("parses a fully-structured plan", () => {
    const result = PlanSchema.parse(basePlan);
    expect(result.summary).toBe("Do the thing");
    expect(result.requirementsTraceability).toBe("");
  });

  it("normalizes a mix of plain-string and structured openQuestions", () => {
    const result = PlanSchema.parse({
      ...basePlan,
      openQuestions: ["Plain question text", { id: "q2", question: "Structured?", requiredForExecution: true }],
    });
    expect(result.openQuestions[0]?.question).toBe("Plain question text");
    expect(result.openQuestions[0]?.requiredForExecution).toBe(false);
    expect(result.openQuestions[1]).toEqual({ id: "q2", question: "Structured?", requiredForExecution: true });
  });

  it("coerces risks/assumptions given as { risk } or { assumption } objects, and falls back to '' for anything else", () => {
    const result = PlanSchema.parse({
      ...basePlan,
      assumptions: [{ assumption: "Users have accounts" }, { text: "Some text form" }, 42],
      risks: [{ risk: "Could break prod" }, { description: "A description form" }],
    });
    expect(result.assumptions).toEqual(["Users have accounts", "Some text form", ""]);
    expect(result.risks).toEqual(["Could break prod", "A description form"]);
  });

  it("defaults requirementsTraceability to an empty string when omitted", () => {
    const result = PlanSchema.parse(basePlan);
    expect(result.requirementsTraceability).toBe("");
  });

  it("keeps requirementsTraceability when explicitly provided", () => {
    const result = PlanSchema.parse({ ...basePlan, requirementsTraceability: "Covers REQ-1" });
    expect(result.requirementsTraceability).toBe("Covers REQ-1");
  });
});
