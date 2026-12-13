import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api } from "./client.ts";

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

describe("api client", () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("GET requests", () => {
    it("getRuns resolves with parsed JSON on success and sends no Content-Type header", async () => {
      const runs = { runs: [{ id: "r1" }] };
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(runs));

      const result = await api.getRuns();

      expect(result).toEqual(runs);
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/runs",
        expect.objectContaining({ headers: {} }),
      );
      const callOptions = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(callOptions.headers["Content-Type"]).toBeUndefined();
    });

    it("getRuns appends the state query param when provided", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));

      await api.getRuns("active");

      expect(global.fetch).toHaveBeenCalledWith(
        "/api/runs?state=active",
        expect.anything(),
      );
    });

    it("getRun resolves with parsed JSON for a specific run id", async () => {
      const payload = { run: { id: "r1" }, artifacts: [], events: [] };
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(payload));

      const result = await api.getRun("r1");

      expect(result).toEqual(payload);
      expect(global.fetch).toHaveBeenCalledWith("/api/runs/r1", expect.anything());
    });

    it("throws an Error using the body's error field when response is not ok", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ error: "Run not found" }, false, 404),
      );

      await expect(api.getRun("missing")).rejects.toThrow("Run not found");
    });

    it("falls back to 'HTTP {status}' when response body has no error field", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({}, false, 500),
      );

      await expect(api.getRun("r1")).rejects.toThrow("HTTP 500");
    });

    it("falls back to 'HTTP {status}' when res.json() itself rejects on an error response", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: false,
        status: 503,
        json: () => Promise.reject(new Error("not json")),
      } as unknown as Response);

      await expect(api.getRun("r1")).rejects.toThrow("HTTP 503");
    });
  });

  describe("POST requests", () => {
    it("approvePlan sends a POST with a JSON Content-Type header and a JSON body", async () => {
      const payload = { ok: true, state: "approved" };
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(payload));

      const result = await api.approvePlan("r1", "looks good");

      expect(result).toEqual(payload);
      expect(global.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/approve-plan",
        expect.objectContaining({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: "looks good" }),
        }),
      );
    });

    it("approvePlan omits the note when not provided", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ ok: true, state: "approved" }),
      );

      await api.approvePlan("r1");

      const callOptions = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({ note: undefined });
    });

    it("propagates error messages for POST requests the same way as GET", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ error: "Plan already approved" }, false, 409),
      );

      await expect(api.approvePlan("r1")).rejects.toThrow("Plan already approved");
    });

    it("approveReview (POST with no body) sends no Content-Type header", async () => {
      (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ ok: true, state: "reviewed" }),
      );

      await api.approveReview("r1");

      const callOptions = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(callOptions.headers["Content-Type"]).toBeUndefined();
      expect(callOptions.method).toBe("POST");
    });
  });
});
