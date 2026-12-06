import { describe, it, expect } from "vitest";
import { z } from "zod";
import { DispositionItemSchema, PlanRevisionSchema } from "../../src/schemas/planRevision.js";

function validDisposition() {
  return { findingId: "f1", status: "accepted", rationale: "Valid point" };
}

function validRevision() {
  return {
    originalPlanVersion: 1,
    revisedPlanVersion: 2,
    reviewId: "rev-1",
    dispositions: [validDisposition()],
  };
}

describe("DispositionItemSchema status normalization", () => {
  it("normalizes 'accepted' to 'accepted'", () => {
    expect(
      DispositionItemSchema.parse({ ...validDisposition(), status: "accepted" }).status,
    ).toBe("accepted");
  });

  it("normalizes 'dismissed' to 'dismissed'", () => {
    expect(
      DispositionItemSchema.parse({ ...validDisposition(), status: "dismissed" }).status,
    ).toBe("dismissed");
  });

  it("normalizes the synonym 'rejected' to 'dismissed'", () => {
    expect(
      DispositionItemSchema.parse({ ...validDisposition(), status: "rejected" }).status,
    ).toBe("dismissed");
  });

  it("normalizes an unrecognized synonym like 'partially_accepted' to 'partially_incorporated'", () => {
    expect(
      DispositionItemSchema.parse({ ...validDisposition(), status: "partially_accepted" })
        .status,
    ).toBe("partially_incorporated");
  });

  it("passes 'partially_incorporated' through unchanged", () => {
    expect(
      DispositionItemSchema.parse({ ...validDisposition(), status: "partially_incorporated" })
        .status,
    ).toBe("partially_incorporated");
  });

  it("rejects a non-string status", () => {
    expect(() =>
      DispositionItemSchema.parse({ ...validDisposition(), status: 1 }),
    ).toThrow(z.ZodError);
  });

  it("throws a ZodError when rationale is missing", () => {
    const input = validDisposition() as Record<string, unknown>;
    delete input.rationale;
    expect(() => DispositionItemSchema.parse(input)).toThrow(z.ZodError);
  });
});

describe("PlanRevisionSchema", () => {
  it("parses a fully valid revision", () => {
    const input = validRevision();
    const result = PlanRevisionSchema.parse(input);
    expect(result).toEqual(input);
  });

  it("rejects a non-positive originalPlanVersion", () => {
    expect(() => PlanRevisionSchema.parse({ ...validRevision(), originalPlanVersion: 0 })).toThrow(
      z.ZodError,
    );
  });

  it("rejects a non-positive revisedPlanVersion", () => {
    expect(() => PlanRevisionSchema.parse({ ...validRevision(), revisedPlanVersion: -1 })).toThrow(
      z.ZodError,
    );
  });

  it("throws a ZodError when dispositions is missing", () => {
    const input = validRevision() as Record<string, unknown>;
    delete input.dispositions;
    expect(() => PlanRevisionSchema.parse(input)).toThrow(z.ZodError);
  });

  it("normalizes a synonym status within a nested disposition", () => {
    const result = PlanRevisionSchema.parse({
      ...validRevision(),
      dispositions: [{ ...validDisposition(), status: "rejected" }],
    });
    expect(result.dispositions[0].status).toBe("dismissed");
  });
});
