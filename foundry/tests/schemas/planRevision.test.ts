import { describe, it, expect } from "vitest";
import { DispositionItemSchema, PlanRevisionSchema } from "../../src/schemas/planRevision.js";

describe("DispositionItemSchema - status normalization", () => {
  it("normalizes 'accepted' to 'accepted'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "accepted",
      rationale: "Fixed as suggested",
    });
    expect(result.status).toBe("accepted");
  });

  it("normalizes 'dismissed' to 'dismissed'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f2",
      status: "dismissed",
      rationale: "Not applicable",
    });
    expect(result.status).toBe("dismissed");
  });

  it("normalizes the synonym 'rejected' to 'dismissed'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f3",
      status: "rejected",
      rationale: "Out of scope",
    });
    expect(result.status).toBe("dismissed");
  });

  it("normalizes any other value (e.g. the synonym 'partially_accepted') to 'partially_incorporated'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f4",
      status: "partially_accepted",
      rationale: "Fixed the main issue, left a follow-up",
    });
    expect(result.status).toBe("partially_incorporated");
  });
});

describe("PlanRevisionSchema", () => {
  it("parses a fully valid plan revision with mixed disposition statuses", () => {
    const revision = {
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [
        { findingId: "f1", status: "accepted", rationale: "Fixed" },
        { findingId: "f2", status: "rejected", rationale: "Out of scope" },
        { findingId: "f3", status: "partially_incorporated", rationale: "Partial" },
      ],
    };
    const result = PlanRevisionSchema.safeParse(revision);
    expect(result.success).toBe(true);
    expect(result.success && result.data.dispositions.map((d) => d.status)).toEqual([
      "accepted",
      "dismissed",
      "partially_incorporated",
    ]);
  });

  it("rejects a non-positive revisedPlanVersion", () => {
    const revision = {
      originalPlanVersion: 1,
      revisedPlanVersion: 0,
      reviewId: "rev-1",
      dispositions: [],
    };
    const result = PlanRevisionSchema.safeParse(revision);
    expect(result.success).toBe(false);
  });
});
