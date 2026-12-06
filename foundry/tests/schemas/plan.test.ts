import { describe, it, expect } from "vitest";
import { z } from "zod";
import { OpenQuestionSchema, PlanSchema, PlanStepSchema } from "../../src/schemas/plan.js";

function validStep() {
  return { id: "s1", title: "Do the thing", description: "Details about doing the thing" };
}

function validPlan() {
  return {
    planVersion: 1,
    summary: "Add a feature",
    assumptions: ["The repo uses TypeScript"],
    openQuestions: [{ id: "q1", question: "Is this ok?", requiredForExecution: false }],
    risks: ["Might break something"],
    steps: [validStep()],
    testPlan: "Run the suite",
    confidence: 0.8,
  };
}

describe("OpenQuestionSchema", () => {
  it("parses the object form unchanged", () => {
    const result = OpenQuestionSchema.parse({
      id: "q9",
      question: "Ready?",
      requiredForExecution: true,
    });
    expect(result).toEqual({ id: "q9", question: "Ready?", requiredForExecution: true });
  });

  it("defaults requiredForExecution to false via .catch when it is not a boolean", () => {
    const result = OpenQuestionSchema.parse({
      id: "q9",
      question: "Ready?",
      requiredForExecution: "yes",
    });
    expect(result.requiredForExecution).toBe(false);
  });

  it("transforms a plain string into an object, synthesizing an id", () => {
    const result = OpenQuestionSchema.parse("Should we strip unknown fields?");
    expect(result).toEqual({
      id: "q1",
      question: "Should we strip unknown fields?",
      requiredForExecution: false,
    });
  });

  it("synthesizes an id that reflects the field's path when nested in a plan", () => {
    const plan = PlanSchema.parse({
      ...validPlan(),
      openQuestions: ["Plain string question"],
    });
    expect(plan.openQuestions[0]).toEqual({
      id: "qopenQuestions-0",
      question: "Plain string question",
      requiredForExecution: false,
    });
  });
});

describe("PlanStepSchema", () => {
  it("parses a valid step", () => {
    expect(PlanStepSchema.parse(validStep())).toEqual(validStep());
  });

  it("throws a ZodError when a required field is missing", () => {
    const input = validStep() as Record<string, unknown>;
    delete input.description;
    expect(() => PlanStepSchema.parse(input)).toThrow(z.ZodError);
  });
});

describe("PlanSchema", () => {
  it("parses a fully valid plan", () => {
    const input = validPlan();
    const result = PlanSchema.parse(input);
    expect(result.summary).toBe(input.summary);
    expect(result.steps).toEqual(input.steps);
  });

  it("defaults requirementsTraceability to an empty string when omitted", () => {
    const result = PlanSchema.parse(validPlan());
    expect(result.requirementsTraceability).toBe("");
  });

  it("coerces plain-string assumptions and risks (FlexString union, string branch)", () => {
    const result = PlanSchema.parse({
      ...validPlan(),
      assumptions: ["plain assumption"],
      risks: ["plain risk"],
    });
    expect(result.assumptions).toEqual(["plain assumption"]);
    expect(result.risks).toEqual(["plain risk"]);
  });

  it("coerces object-shaped assumptions/risks via description/text/risk/assumption keys", () => {
    const result = PlanSchema.parse({
      ...validPlan(),
      assumptions: [{ description: "from description" }, { text: "from text" }],
      risks: [{ risk: "from risk" }, { assumption: "from assumption" }],
    });
    expect(result.assumptions).toEqual(["from description", "from text"]);
    expect(result.risks).toEqual(["from risk", "from assumption"]);
  });

  it("falls back to an empty string for an unrecognized FlexString shape", () => {
    const result = PlanSchema.parse({
      ...validPlan(),
      assumptions: [{ unrelatedKey: "nope" }, 42],
    });
    expect(result.assumptions).toEqual(["", ""]);
  });

  it("rejects a non-positive planVersion", () => {
    expect(() => PlanSchema.parse({ ...validPlan(), planVersion: 0 })).toThrow(z.ZodError);
  });

  it("rejects a confidence outside the [0,1] range", () => {
    expect(() => PlanSchema.parse({ ...validPlan(), confidence: 1.5 })).toThrow(z.ZodError);
    expect(() => PlanSchema.parse({ ...validPlan(), confidence: -0.1 })).toThrow(z.ZodError);
  });

  it("throws a ZodError when a required top-level field is missing", () => {
    const input = validPlan() as Record<string, unknown>;
    delete input.steps;
    expect(() => PlanSchema.parse(input)).toThrow(z.ZodError);
  });
});
