import { describe, it, expect } from "vitest";
import { OpenQuestionSchema, PlanStepSchema, PlanSchema } from "../../src/schemas/plan.js";

describe("OpenQuestionSchema", () => {
  it("accepts the full object form unchanged", () => {
    const result = OpenQuestionSchema.parse({
      id: "q1",
      question: "Should we strip unknown fields?",
      requiredForExecution: true,
    });
    expect(result).toEqual({
      id: "q1",
      question: "Should we strip unknown fields?",
      requiredForExecution: true,
    });
  });

  it("defaults requiredForExecution to false when it is not a boolean", () => {
    const result = OpenQuestionSchema.parse({
      id: "q2",
      question: "Is this required?",
      requiredForExecution: "yes" as unknown as boolean,
    });
    expect(result.requiredForExecution).toBe(false);
  });

  it("normalizes a plain string into the object shape with requiredForExecution=false", () => {
    const result = OpenQuestionSchema.parse("Should validation strip unknown fields?");
    expect(result.question).toBe("Should validation strip unknown fields?");
    expect(result.requiredForExecution).toBe(false);
    expect(result.id).toMatch(/^q/);
  });

  it("rejects an object missing the required question field", () => {
    const result = OpenQuestionSchema.safeParse({ id: "q1" });
    expect(result.success).toBe(false);
  });
});

describe("PlanStepSchema", () => {
  it("accepts a valid step", () => {
    const result = PlanStepSchema.safeParse({
      id: "s1",
      title: "Create middleware",
      description: "Add src/middleware/validation.ts",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a step missing a description", () => {
    const result = PlanStepSchema.safeParse({ id: "s1", title: "Create middleware" });
    expect(result.success).toBe(false);
  });
});

describe("PlanSchema", () => {
  const baseStep = { id: "s1", title: "Do the thing", description: "Details" };

  it("parses a minimal valid plan, defaulting requirementsTraceability to an empty string", () => {
    const result = PlanSchema.parse({
      planVersion: 1,
      summary: "Summary",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.8,
    });
    expect(result.requirementsTraceability).toBe("");
  });

  it("accepts an explicit requirementsTraceability", () => {
    const result = PlanSchema.parse({
      planVersion: 1,
      summary: "Summary",
      requirementsTraceability: "Covers all acceptance criteria",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.8,
    });
    expect(result.requirementsTraceability).toBe("Covers all acceptance criteria");
  });

  it("coerces assumptions/risks given as { description } objects into plain strings", () => {
    const result = PlanSchema.parse({
      planVersion: 1,
      summary: "Summary",
      assumptions: [{ description: "Uses Fastify" }],
      openQuestions: [],
      risks: [{ risk: "Breaking existing clients" }],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.8,
    });
    expect(result.assumptions).toEqual(["Uses Fastify"]);
    expect(result.risks).toEqual(["Breaking existing clients"]);
  });

  it("coerces assumptions given as { text } or { assumption } objects into plain strings", () => {
    const result = PlanSchema.parse({
      planVersion: 1,
      summary: "Summary",
      assumptions: [{ text: "Zod is available" }, { assumption: "No existing middleware" }],
      openQuestions: [],
      risks: [],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.8,
    });
    expect(result.assumptions).toEqual(["Zod is available", "No existing middleware"]);
  });

  it("falls back to an empty string for an assumption/risk of an unrecognized shape", () => {
    const result = PlanSchema.parse({
      planVersion: 1,
      summary: "Summary",
      assumptions: [{ somethingElse: true }],
      openQuestions: [],
      risks: [42],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.8,
    });
    expect(result.assumptions).toEqual([""]);
    expect(result.risks).toEqual([""]);
  });

  it("normalizes mixed string/object openQuestions entries", () => {
    const result = PlanSchema.parse({
      planVersion: 1,
      summary: "Summary",
      assumptions: [],
      openQuestions: [
        "Plain question?",
        { id: "q2", question: "Object question?", requiredForExecution: true },
      ],
      risks: [],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.8,
    });
    expect(result.openQuestions).toHaveLength(2);
    expect(result.openQuestions[0]?.question).toBe("Plain question?");
    expect(result.openQuestions[1]).toEqual({
      id: "q2",
      question: "Object question?",
      requiredForExecution: true,
    });
  });

  it.each([-0.1, 1.1])("rejects a confidence of %d outside the 0-1 range", (confidence) => {
    const result = PlanSchema.safeParse({
      planVersion: 1,
      summary: "Summary",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-positive planVersion", () => {
    const result = PlanSchema.safeParse({
      planVersion: 0,
      summary: "Summary",
      assumptions: [],
      openQuestions: [],
      risks: [],
      steps: [baseStep],
      testPlan: "Run the tests",
      confidence: 0.5,
    });
    expect(result.success).toBe(false);
  });
});
