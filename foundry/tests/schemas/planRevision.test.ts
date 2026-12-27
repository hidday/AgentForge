import { describe, it, expect } from "vitest";
import { PlanRevisionSchema } from "../../src/schemas/planRevision.js";

function validRevision(overrides: Record<string, unknown> = {}) {
  return {
    originalPlanVersion: 1,
    revisedPlanVersion: 2,
    reviewId: "rev-001",
    dispositions: [{ findingId: "f1", status: "accepted", rationale: "Makes sense" }],
    ...overrides,
  };
}

describe("PlanRevisionSchema disposition status normalization", () => {
  it("keeps 'accepted' as-is", () => {
    const result = PlanRevisionSchema.safeParse(
      validRevision({
        dispositions: [{ findingId: "f1", status: "accepted", rationale: "r" }],
      }),
    );
    expect(result.success).toBe(true);
    expect(result.success && result.data.dispositions[0]?.status).toBe("accepted");
  });

  it("keeps 'dismissed' as-is", () => {
    const result = PlanRevisionSchema.safeParse(
      validRevision({
        dispositions: [{ findingId: "f1", status: "dismissed", rationale: "r" }],
      }),
    );
    expect(result.success).toBe(true);
    expect(result.success && result.data.dispositions[0]?.status).toBe("dismissed");
  });

  it("normalizes the synonym 'rejected' to 'dismissed'", () => {
    const result = PlanRevisionSchema.safeParse(
      validRevision({
        dispositions: [{ findingId: "f1", status: "rejected", rationale: "r" }],
      }),
    );
    expect(result.success).toBe(true);
    expect(result.success && result.data.dispositions[0]?.status).toBe("dismissed");
  });

  it("normalizes any other unknown value to 'partially_incorporated'", () => {
    const result = PlanRevisionSchema.safeParse(
      validRevision({
        dispositions: [{ findingId: "f1", status: "partially_accepted", rationale: "r" }],
      }),
    );
    expect(result.success).toBe(true);
    expect(result.success && result.data.dispositions[0]?.status).toBe("partially_incorporated");
  });
});

describe("PlanRevisionSchema", () => {
  it("parses a fully valid plan revision", () => {
    const result = PlanRevisionSchema.safeParse(validRevision());
    expect(result.success).toBe(true);
  });

  it("fails when revisedPlanVersion is not a positive integer", () => {
    const result = PlanRevisionSchema.safeParse(validRevision({ revisedPlanVersion: -1 }));
    expect(result.success).toBe(false);
  });

  it("fails when dispositions is missing", () => {
    const { dispositions: _omit, ...rest } = validRevision();
    const result = PlanRevisionSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});
