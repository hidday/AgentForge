import { describe, it, expect, vi, beforeEach } from "vitest";
import { api } from "./client.ts";

describe("api client extra2 — falsy optional-note branches", () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ ok: true }),
    }) as unknown as typeof fetch;
  });

  it("rejectPlan omits context when not provided", async () => {
    await api.rejectPlan("run-1");
    const body = JSON.parse((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body).toEqual({ context: undefined, mode: "iterate" });
  });

  it("reReviewPlan omits note when not provided", async () => {
    await api.reReviewPlan("run-1");
    const body = JSON.parse((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body).toEqual({ note: undefined });
  });

  it("revisePlan omits note when not provided", async () => {
    await api.revisePlan("run-1");
    const body = JSON.parse((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body).toEqual({ note: undefined });
  });
});
