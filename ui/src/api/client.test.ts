import { describe, it, expect, vi, beforeEach } from "vitest";
import { api } from "./client.ts";

function mockFetchOnce(response: {
  ok: boolean;
  status?: number;
  json: () => Promise<unknown>;
}) {
  const fetchMock = fetch as unknown as ReturnType<typeof vi.fn>;
  fetchMock.mockResolvedValueOnce(response as unknown as Response);
}

describe("api client", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  // ---------------------------------------------------------------------
  // URL / method / body construction
  // ---------------------------------------------------------------------
  describe("request construction", () => {
    it("getRuns() with no state hits /api/runs with no query string", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ runs: [] }) });
      await api.getRuns();
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs",
        expect.objectContaining({ headers: {} }),
      );
    });

    it("getRuns(state) appends ?state=<state>", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ runs: [] }) });
      await api.getRuns("Done");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs?state=Done",
        expect.anything(),
      );
    });

    it("getRun(id) hits /api/runs/:id and returns the parsed body", async () => {
      const payload = { run: { id: "r1" }, artifacts: [], events: [] };
      mockFetchOnce({ ok: true, json: async () => payload });
      const result = await api.getRun("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1", expect.anything());
      expect(result).toEqual(payload);
    });

    it("getRunSkills(runId) hits /api/runs/:id/skills", async () => {
      mockFetchOnce({
        ok: true,
        json: async () => ({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
      });
      await api.getRunSkills("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/skills", expect.anything());
    });

    it("getArtifacts(runId) hits /api/runs/:id/artifacts", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ artifacts: [] }) });
      await api.getArtifacts("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/artifacts", expect.anything());
    });

    it("getEvents(runId) hits /api/runs/:id/events", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ events: [] }) });
      await api.getEvents("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/events", expect.anything());
    });

    it("approvePlan sends POST with note in the body when provided", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "Done" }) });
      await api.approvePlan("r1", "looks good");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/approve-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: "looks good" }),
      });
    });

    it("approvePlan omits note from the body when not provided", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "Done" }) });
      await api.approvePlan("r1");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/approve-plan",
        expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
      );
    });

    it("rejectPlan defaults mode to 'iterate' when not provided", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "Done" }) });
      await api.rejectPlan("r1");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/reject-plan",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ context: undefined, mode: "iterate" }),
        }),
      );
    });

    it("rejectPlan forwards an explicit context and mode", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "Done" }) });
      await api.rejectPlan("r1", "needs rework", "fresh");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/reject-plan",
        expect.objectContaining({
          body: JSON.stringify({ context: "needs rework", mode: "fresh" }),
        }),
      );
    });

    it("reReviewPlan sends POST with optional note", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, runId: "r1" }) });
      await api.reReviewPlan("r1", "note");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/re-review-plan",
        expect.objectContaining({ body: JSON.stringify({ note: "note" }) }),
      );
    });

    it("reReviewPlan omits note from the body when not provided", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, runId: "r1" }) });
      await api.reReviewPlan("r1");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/re-review-plan",
        expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
      );
    });

    it("revisePlan sends POST with optional note", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, runId: "r1" }) });
      await api.revisePlan("r1");
      expect(fetch).toHaveBeenCalledWith(
        "/api/runs/r1/actions/revise-plan",
        expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
      );
    });

    it("approveReview sends a bodyless POST (no Content-Type header)", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "Done" }) });
      await api.approveReview("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/approve-review", {
        headers: {},
        method: "POST",
      });
    });

    it("pauseRun sends a bodyless POST", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true }) });
      await api.pauseRun("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/pause", {
        headers: {},
        method: "POST",
      });
    });

    it("resumeRun sends a bodyless POST", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true }) });
      await api.resumeRun("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/resume", {
        headers: {},
        method: "POST",
      });
    });

    it("retryStage sends a bodyless POST", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "Done", retrying: true }) });
      await api.retryStage("r1");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/retry", {
        headers: {},
        method: "POST",
      });
    });

    it("getActiveProcesses() with no runId hits /api/processes", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ processes: [] }) });
      await api.getActiveProcesses();
      expect(fetch).toHaveBeenCalledWith("/api/processes", expect.anything());
    });

    it("getActiveProcesses(runId) appends ?runId=<id>", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ processes: [] }) });
      await api.getActiveProcesses("r1");
      expect(fetch).toHaveBeenCalledWith("/api/processes?runId=r1", expect.anything());
    });

    it("getProcessOutput(processId) hits /api/processes/:id/output", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ processId: "p1", output: "hi" }) });
      const result = await api.getProcessOutput("p1");
      expect(fetch).toHaveBeenCalledWith("/api/processes/p1/output", expect.anything());
      expect(result).toEqual({ processId: "p1", output: "hi" });
    });

    it("fetchPendingIssues hits /api/linear/pending", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ issues: [] }) });
      await api.fetchPendingIssues();
      expect(fetch).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
    });

    it("ingestIssues sends POST with the issueIds array as the body", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, started: [], skipped: [] }) });
      await api.ingestIssues(["a", "b"]);
      expect(fetch).toHaveBeenCalledWith("/api/linear/ingest", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ issueIds: ["a", "b"] }),
      });
    });

    it("answerQuestions sends POST with the answers array as the body", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ ok: true, run: {} }) });
      const answers = [{ questionId: "q1", answer: "yes" }];
      await api.answerQuestions("r1", answers);
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/answer-questions", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ answers }),
      });
    });

    it("sendChatMessage sends POST with the message as the body and returns the reply", async () => {
      mockFetchOnce({ ok: true, json: async () => ({ reply: "hi there", durationMs: 42 }) });
      const result = await api.sendChatMessage("r1", "hello");
      expect(fetch).toHaveBeenCalledWith("/api/runs/r1/chat", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ message: "hello" }),
      });
      expect(result).toEqual({ reply: "hi there", durationMs: 42 });
    });
  });

  // ---------------------------------------------------------------------
  // HTTP error status handling
  // ---------------------------------------------------------------------
  describe("error responses", () => {
    it("throws an Error using the response body's `error` field on a 404", async () => {
      mockFetchOnce({
        ok: false,
        status: 404,
        json: async () => ({ error: "Run not found" }),
      });
      await expect(api.getRun("missing")).rejects.toThrow("Run not found");
    });

    it("throws an Error using the response body's `error` field on a 500", async () => {
      mockFetchOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: "Internal failure" }),
      });
      await expect(api.getRuns()).rejects.toThrow("Internal failure");
    });

    it("falls back to `HTTP <status>` when the error body has no `error` field", async () => {
      mockFetchOnce({
        ok: false,
        status: 503,
        json: async () => ({}),
      });
      await expect(api.getRuns()).rejects.toThrow("HTTP 503");
    });

    it("falls back to `HTTP <status>` when the error body cannot be parsed as JSON", async () => {
      mockFetchOnce({
        ok: false,
        status: 502,
        json: async () => {
          throw new Error("not json");
        },
      });
      await expect(api.getRuns()).rejects.toThrow("HTTP 502");
    });
  });

  // ---------------------------------------------------------------------
  // Malformed JSON on a successful (ok) response
  // ---------------------------------------------------------------------
  describe("malformed success response", () => {
    it("propagates the rejection when res.json() fails on an ok response", async () => {
      mockFetchOnce({
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
      });
      await expect(api.getRuns()).rejects.toThrow("Unexpected token");
    });
  });
});
