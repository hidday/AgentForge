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
    globalThis.fetch = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("GET requests", () => {
    it("getRuns resolves with parsed JSON on success and sends no Content-Type header", async () => {
      const runs = { runs: [{ id: "r1" }] };
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(runs));

      const result = await api.getRuns();

      expect(result).toEqual(runs);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs",
        expect.objectContaining({ headers: {} }),
      );
      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(callOptions.headers["Content-Type"]).toBeUndefined();
    });

    it("getRuns appends the state query param when provided", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));

      await api.getRuns("active");

      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs?state=active",
        expect.anything(),
      );
    });

    it("getRun resolves with parsed JSON for a specific run id", async () => {
      const payload = { run: { id: "r1" }, artifacts: [], events: [] };
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(payload));

      const result = await api.getRun("r1");

      expect(result).toEqual(payload);
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs/r1", expect.anything());
    });

    it("throws an Error using the body's error field when response is not ok", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ error: "Run not found" }, false, 404),
      );

      await expect(api.getRun("missing")).rejects.toThrow("Run not found");
    });

    it("falls back to 'HTTP {status}' when response body has no error field", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({}, false, 500),
      );

      await expect(api.getRun("r1")).rejects.toThrow("HTTP 500");
    });

    it("falls back to 'HTTP {status}' when res.json() itself rejects on an error response", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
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
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(payload));

      const result = await api.approvePlan("r1", "looks good");

      expect(result).toEqual(payload);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/approve-plan",
        expect.objectContaining({
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: "looks good" }),
        }),
      );
    });

    it("approvePlan omits the note when not provided", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ ok: true, state: "approved" }),
      );

      await api.approvePlan("r1");

      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({ note: undefined });
    });

    it("propagates error messages for POST requests the same way as GET", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ error: "Plan already approved" }, false, 409),
      );

      await expect(api.approvePlan("r1")).rejects.toThrow("Plan already approved");
    });

    it("approveReview (POST with no body) sends no Content-Type header", async () => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
        jsonResponse({ ok: true, state: "reviewed" }),
      );

      await api.approveReview("r1");

      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(callOptions.headers["Content-Type"]).toBeUndefined();
      expect(callOptions.method).toBe("POST");
    });
  });

  describe("remaining endpoints (thin wrappers over request())", () => {
    beforeEach(() => {
      (globalThis.fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));
    });

    it("getRunSkills calls the run skills endpoint", async () => {
      await api.getRunSkills("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs/r1/skills", expect.anything());
    });

    it("getArtifacts calls the artifacts endpoint", async () => {
      await api.getArtifacts("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs/r1/artifacts", expect.anything());
    });

    it("getEvents calls the events endpoint", async () => {
      await api.getEvents("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs/r1/events", expect.anything());
    });

    it("rejectPlan sends context and defaults mode to 'iterate'", async () => {
      await api.rejectPlan("r1", "needs work");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/reject-plan",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ context: "needs work", mode: "iterate" }),
        }),
      );
    });

    it("rejectPlan honors an explicit mode and omits context when absent", async () => {
      await api.rejectPlan("r1", undefined, "fresh");
      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({ context: undefined, mode: "fresh" });
    });

    it("reReviewPlan posts to the re-review-plan endpoint with a note", async () => {
      await api.reReviewPlan("r1", "note");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/re-review-plan",
        expect.objectContaining({ method: "POST" }),
      );
      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({ note: "note" });
    });

    it("reReviewPlan omits the note when not provided", async () => {
      await api.reReviewPlan("r1");
      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({});
    });

    it("revisePlan posts to the revise-plan endpoint with a note", async () => {
      await api.revisePlan("r1", "note");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/revise-plan",
        expect.objectContaining({ method: "POST" }),
      );
      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({ note: "note" });
    });

    it("revisePlan omits the note when not provided", async () => {
      await api.revisePlan("r1");
      const callOptions = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1];
      expect(JSON.parse(callOptions.body)).toEqual({});
    });

    it("pauseRun posts to the pause endpoint", async () => {
      await api.pauseRun("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/pause",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("resumeRun posts to the resume endpoint", async () => {
      await api.resumeRun("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/resume",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("retryStage posts to the retry endpoint", async () => {
      await api.retryStage("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/retry",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("getActiveProcesses with no runId omits the query string", async () => {
      await api.getActiveProcesses();
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/processes", expect.anything());
    });

    it("getActiveProcesses with a runId appends it as a query param", async () => {
      await api.getActiveProcesses("r1");
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/processes?runId=r1", expect.anything());
    });

    it("getProcessOutput calls the process output endpoint", async () => {
      await api.getProcessOutput("p1");
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/processes/p1/output", expect.anything());
    });

    it("fetchPendingIssues calls the linear pending endpoint", async () => {
      await api.fetchPendingIssues();
      expect(globalThis.fetch).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
    });

    it("ingestIssues posts the issue ids to the linear ingest endpoint", async () => {
      await api.ingestIssues(["a", "b"]);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/linear/ingest",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ issueIds: ["a", "b"] }),
        }),
      );
    });

    it("answerQuestions posts answers to the answer-questions endpoint", async () => {
      const answers = [{ questionId: "q1", answer: "yes" }];
      await api.answerQuestions("r1", answers);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/answer-questions",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ answers }),
        }),
      );
    });

    it("sendChatMessage posts the message to the chat endpoint", async () => {
      await api.sendChatMessage("r1", "hello");
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/runs/r1/chat",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ message: "hello" }),
        }),
      );
    });
  });
});
