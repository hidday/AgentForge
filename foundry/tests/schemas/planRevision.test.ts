import { describe, it, expect } from "vitest";
import {
  DispositionStatus,
  DispositionItemSchema,
  PlanRevisionSchema,
} from "../../src/schemas/planRevision.js";

describe("DispositionStatus", () => {
  it("accepts the three canonical values", () => {
    for (const status of ["accepted", "dismissed", "partially_incorporated"] as const) {
      expect(DispositionStatus.safeParse(status).success).toBe(true);
    }
  });

  it("rejects an arbitrary string", () => {
    expect(DispositionStatus.safeParse("something_else").success).toBe(false);
  });
});

describe("DispositionItemSchema (NormalizedDispositionStatus)", () => {
  it("keeps 'accepted' as-is", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "accepted",
      rationale: "Valid point",
    });
    expect(result.status).toBe("accepted");
  });

  it("keeps 'dismissed' as-is", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "dismissed",
      rationale: "Out of scope",
    });
    expect(result.status).toBe("dismissed");
  });

  it("normalizes the synonym 'rejected' to 'dismissed'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "rejected",
      rationale: "Out of scope",
    });
    expect(result.status).toBe("dismissed");
  });

  it("normalizes any other value (e.g. 'partially_accepted') to 'partially_incorporated'", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "partially_accepted",
      rationale: "Did part of it",
    });
    expect(result.status).toBe("partially_incorporated");
  });

  it("normalizes an unrecognized/garbage value the same way", () => {
    const result = DispositionItemSchema.parse({
      findingId: "f1",
      status: "totally_unknown_value",
      rationale: "whatever",
    });
    expect(result.status).toBe("partially_incorporated");
  });

  it("rejects a disposition item missing rationale", () => {
    const result = DispositionItemSchema.safeParse({ findingId: "f1", status: "accepted" });
    expect(result.success).toBe(false);
  });
});

describe("PlanRevisionSchema", () => {
  it("accepts a valid plan revision with dispositions", () => {
    const result = PlanRevisionSchema.safeParse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "plan-rev-001",
      dispositions: [{ findingId: "f1", status: "accepted", rationale: "Good catch" }],
    });
    expect(result.success).toBe(true);
  });

  it("accepts an empty dispositions array", () => {
    const result = PlanRevisionSchema.safeParse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      reviewId: "plan-rev-001",
      dispositions: [],
    });
    expect(result.success).toBe(true);
  });

  it.each([0, -1])("rejects a non-positive originalPlanVersion of %d", (originalPlanVersion) => {
    const result = PlanRevisionSchema.safeParse({
      originalPlanVersion,
      revisedPlanVersion: 2,
      reviewId: "plan-rev-001",
      dispositions: [],
    });
    expect(result.success).toBe(false);
  });

  it.each([0, -1])("rejects a non-positive revisedPlanVersion of %d", (revisedPlanVersion) => {
    const result = PlanRevisionSchema.safeParse({
      originalPlanVersion: 1,
      revisedPlanVersion,
      reviewId: "plan-rev-001",
      dispositions: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a plan revision missing reviewId", () => {
    const result = PlanRevisionSchema.safeParse({
      originalPlanVersion: 1,
      revisedPlanVersion: 2,
      dispositions: [],
    });
    expect(result.success).toBe(false);
  });
});
