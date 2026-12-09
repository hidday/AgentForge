import { describe, it, expect } from "vitest";
import { DispositionItemSchema, PlanRevisionSchema } from "../../src/schemas/planRevision.js";

describe("DispositionItemSchema normalization", () => {
  it("keeps 'accepted' as-is", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "accepted",
      rationale: "Looks good",
    });
    expect(result.status).toBe("accepted");
  });

  it("normalizes both 'dismissed' and 'rejected' to 'dismissed'", () => {
    expect(
      DispositionItemSchema.parse({ findingId: "f1", status: "dismissed", rationale: "r" })
        .status,
    ).toBe("dismissed");
    expect(
      DispositionItemSchema.parse({ findingId: "f2", status: "rejected", rationale: "r" }).status,
    ).toBe("dismissed");
  });

  it("normalizes any other synonym (e.g. 'partially_accepted') to 'partially_incorporated'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f3",
      status: "partially_accepted",
      rationale: "r",
    });
    expect(result.status).toBe("partially_incorporated");
  });
});

describe("PlanRevisionSchema", () => {
  it("parses a full revision payload with multiple dispositions", () => {
    const result = PlanRevisionSchema.parse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [
        { findingId: "f1", status: "accepted", rationale: "ok" },
        { findingId: "f2", status: "weird-synonym", rationale: "ok" },
      ],
    });
    expect(result.dispositions).toHaveLength(2);
    expect(result.dispositions[1].status).toBe("partially_incorporated");
  });

  it("rejects a non-positive revisedPlanVersion", () => {
    expect(() =>
      PlanRevisionSchema.parse({
        originalPlanVersion: 1,
        revisedPlanVersion: 0,
        reviewId: "rev-1",
        dispositions: [],
      }),
    ).toThrow();
  });
});
