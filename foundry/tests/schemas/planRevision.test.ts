import { describe, it, expect } from "vitest";
import {
  DispositionStatus,
  DispositionItemSchema,
  PlanRevisionSchema,
} from "../../src/schemas/planRevision.js";

describe("DispositionStatus / NormalizedDispositionStatus", () => {
  it("passes through 'accepted' unchanged", () => {
    const result = DispositionItemSchema.safeParse({
      findingId: "f1",
      status: "accepted",
      rationale: "Real bug",
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.status).toBe("accepted");
  });

  it("passes through 'dismissed' unchanged", () => {
    const result = DispositionItemSchema.safeParse({
      findingId: "f1",
      status: "dismissed",
      rationale: "Not applicable",
    });
    expect(result.success && result.data.status).toBe("dismissed");
  });

  it("normalizes the synonym 'rejected' to 'dismissed'", () => {
    const result = DispositionItemSchema.safeParse({
      findingId: "f1",
      status: "rejected",
      rationale: "Not applicable",
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.status).toBe("dismissed");
  });

  it("normalizes any other unrecognized value to 'partially_incorporated'", () => {
    const result = DispositionItemSchema.safeParse({
      findingId: "f1",
      status: "partially_accepted",
      rationale: "Took part of the suggestion",
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.status).toBe("partially_incorporated");
  });

  it("DispositionStatus enum itself only accepts the three canonical values", () => {
    expect(DispositionStatus.safeParse("accepted").success).toBe(true);
    expect(DispositionStatus.safeParse("dismissed").success).toBe(true);
    expect(DispositionStatus.safeParse("partially_incorporated").success).toBe(true);
    expect(DispositionStatus.safeParse("rejected").success).toBe(false);
  });
});

describe("PlanRevisionSchema", () => {
  function makeValid() {
    return {
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "rev-1",
      dispositions: [{ findingId: "f1", status: "accepted", rationale: "r" }],
    };
  }

  it("accepts a well-formed plan revision", () => {
    expect(PlanRevisionSchema.safeParse(makeValid()).success).toBe(true);
  });

  it("accepts an empty dispositions array", () => {
    expect(PlanRevisionSchema.safeParse({ ...makeValid(), dispositions: [] }).success).toBe(true);
  });

  it("rejects a non-positive originalPlanVersion", () => {
    expect(
      PlanRevisionSchema.safeParse({ ...makeValid(), originalPlanVersion: 0 }).success,
    ).toBe(false);
  });

  it("rejects a non-positive revisedPlanVersion", () => {
    expect(
      PlanRevisionSchema.safeParse({ ...makeValid(), revisedPlanVersion: -1 }).success,
    ).toBe(false);
  });

  it("rejects a revision missing reviewId", () => {
    const { reviewId: _r, ...rest } = makeValid();
    expect(PlanRevisionSchema.safeParse(rest).success).toBe(false);
  });
});
