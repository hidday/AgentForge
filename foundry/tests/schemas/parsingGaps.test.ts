import { describe, it, expect } from "vitest";
import { CheckResultSchema } from "../../src/schemas/executionReport.js";
import { OpenQuestionSchema, PlanSchema } from "../../src/schemas/plan.js";
import { PlanRevisionSchema } from "../../src/schemas/planRevision.js";

describe("CheckResultSchema status normalization", () => {
  it.each(["pass", "fail", "skip"] as const)("passes a known status %s through unchanged", (status) => {
    const result = CheckResultSchema.parse({ status, details: "ran" });
    expect(result.status).toBe(status);
  });

  it("coerces an unrecognized status string to 'skip'", () => {
    const result = CheckResultSchema.parse({ status: "errored", details: "unexpected tool output" });
    expect(result.status).toBe("skip");
  });
});

describe("OpenQuestionSchema", () => {
  it("normalizes a plain string into an object with a derived id and requiredForExecution=false", () => {
    const parsed = OpenQuestionSchema.parse("Should we use Postgres or SQLite?");
    expect(parsed.question).toBe("Should we use Postgres or SQLite?");
    expect(parsed.requiredForExecution).toBe(false);
    expect(typeof parsed.id).toBe("string");
    expect(parsed.id.startsWith("q")).toBe(true);
  });

  it("accepts the object form unchanged", () => {
    const parsed = OpenQuestionSchema.parse({ id: "q1", question: "Why?", requiredForExecution: true });
    expect(parsed).toEqual({ id: "q1", question: "Why?", requiredForExecution: true });
  });
});

describe("PlanSchema with string-form open questions", () => {
  it("parses a plan whose openQuestions mix object and plain-string forms", () => {
    const plan = PlanSchema.parse({
      planVersion: 1,
      summary: "Add a feature",
      assumptions: [],
      openQuestions: ["Is this in scope?", { id: "q2", question: "Which repo?", requiredForExecution: true }],
      risks: [],
      steps: [{ id: "s1", title: "Step", description: "desc" }],
      testPlan: "run tests",
      confidence: 0.9,
    });
    expect(plan.openQuestions[0].question).toBe("Is this in scope?");
    expect(plan.openQuestions[0].requiredForExecution).toBe(false);
    expect(plan.openQuestions[1]).toEqual({ id: "q2", question: "Which repo?", requiredForExecution: true });
  });
});

describe("PlanRevisionSchema disposition status normalization", () => {
  it("maps 'dismissed' through unchanged", () => {
    const parsed = PlanRevisionSchema.parse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [{ findingId: "f1", status: "dismissed", rationale: "not applicable" }],
    });
    expect(parsed.dispositions[0].status).toBe("dismissed");
  });

  it("normalizes the synonym 'rejected' to 'dismissed'", () => {
    const parsed = PlanRevisionSchema.parse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [{ findingId: "f1", status: "rejected", rationale: "won't fix" }],
    });
    expect(parsed.dispositions[0].status).toBe("dismissed");
  });

  it("normalizes an unrecognized synonym like 'partially_accepted' to 'partially_incorporated'", () => {
    const parsed = PlanRevisionSchema.parse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [{ findingId: "f1", status: "partially_accepted", rationale: "mostly" }],
    });
    expect(parsed.dispositions[0].status).toBe("partially_incorporated");
  });

  it("maps 'accepted' through unchanged", () => {
    const parsed = PlanRevisionSchema.parse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [{ findingId: "f1", status: "accepted", rationale: "good catch" }],
    });
    expect(parsed.dispositions[0].status).toBe("accepted");
  });
});
