import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api } from "./client";

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 500) {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

describe("api client", () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe("request() success path", () => {
    it("resolves with the parsed JSON body on a successful response", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      const result = await api.getRuns();
      expect(result).toEqual({ runs: [] });
    });

    it("hits the correct base path with no query string when no state filter is given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      await api.getRuns();
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs",
        expect.objectContaining({ headers: {} }),
      );
    });

    it("appends a state query param when a filter is given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      await api.getRuns("Planning");
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs?state=Planning",
        expect.anything(),
      );
    });

    it("does not set a Content-Type header for a GET request with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ run: {}, artifacts: [], events: [] }));
      await api.getRun("run-1");
      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers["Content-Type"]).toBeUndefined();
    });

    it("sets Content-Type: application/json and a JSON body for POST requests with a body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
      await api.approvePlan("run-1", "go ahead");
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/actions/approve-plan");
      expect(options.method).toBe("POST");
      expect(options.headers["Content-Type"]).toBe("application/json");
      expect(JSON.parse(options.body)).toEqual({ note: "go ahead" });
    });

    it("omits the note field (sends undefined) when approvePlan is called without one", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
      await api.approvePlan("run-1");
      const [, options] = fetchMock.mock.calls[0];
      // JSON.stringify drops keys whose value is undefined
      expect(JSON.parse(options.body)).toEqual({});
    });
  });

  describe("request() error path", () => {
    it("throws an Error using the server-provided error message on a non-ok response", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "Run not found" }, false, 404));
      await expect(api.getRun("missing")).rejects.toThrow("Run not found");
    });

    it("falls back to 'HTTP <status>' when the error body has no `error` field", async () => {
      fetchMock.mockResolvedValue(jsonResponse({}, false, 500));
      await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
    });

    it("falls back to 'HTTP <status>' when the error body is not valid JSON", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 503,
        json: () => Promise.reject(new Error("not json")),
      } as unknown as Response);
      await expect(api.getRun("run-1")).rejects.toThrow("HTTP 503");
    });
  });

  describe("endpoint coverage", () => {
    it("getRunSkills hits /runs/:id/skills", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
      );
      await api.getRunSkills("run-1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/skills", expect.anything());
    });

    it("getArtifacts hits /runs/:id/artifacts", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ artifacts: [] }));
      await api.getArtifacts("run-1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/artifacts", expect.anything());
    });

    it("getEvents hits /runs/:id/events", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ events: [] }));
      await api.getEvents("run-1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/events", expect.anything());
    });

    it("rejectPlan defaults mode to 'iterate' and sends context only when provided", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));
      await api.rejectPlan("run-1");
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/actions/reject-plan");
      expect(JSON.parse(options.body)).toEqual({ mode: "iterate" });
    });

    it("rejectPlan forwards an explicit context and mode", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));
      await api.rejectPlan("run-1", "needs more detail", "fresh");
      const [, options] = fetchMock.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({ context: "needs more detail", mode: "fresh" });
    });

    it("reReviewPlan posts to the re-review-plan action", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
      await api.reReviewPlan("run-1", "note");
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/actions/re-review-plan");
      expect(JSON.parse(options.body)).toEqual({ note: "note" });
    });

    it("reReviewPlan omits the note field when called without one", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
      await api.reReviewPlan("run-1");
      const [, options] = fetchMock.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({});
    });

    it("revisePlan posts to the revise-plan action", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
      await api.revisePlan("run-1");
      const [url] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/actions/revise-plan");
    });

    it("approveReview posts with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));
      await api.approveReview("run-1");
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/actions/approve-review");
      expect(options.method).toBe("POST");
      expect(options.body).toBeUndefined();
      expect(options.headers["Content-Type"]).toBeUndefined();
    });

    it("pauseRun and resumeRun post to their respective actions", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
      await api.pauseRun("run-1");
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/pause",
        expect.objectContaining({ method: "POST" }),
      );

      await api.resumeRun("run-1");
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/resume",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("retryStage posts to the retry action", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing", retrying: true }));
      await api.retryStage("run-1");
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/retry",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("getActiveProcesses omits the query string when no runId is given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
      await api.getActiveProcesses();
      expect(fetchMock).toHaveBeenCalledWith("/api/processes", expect.anything());
    });

    it("getActiveProcesses includes a runId query param when given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
      await api.getActiveProcesses("run-1");
      expect(fetchMock).toHaveBeenCalledWith("/api/processes?runId=run-1", expect.anything());
    });

    it("getProcessOutput hits /processes/:id/output", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processId: "p1", output: "log" }));
      await api.getProcessOutput("p1");
      expect(fetchMock).toHaveBeenCalledWith("/api/processes/p1/output", expect.anything());
    });

    it("fetchPendingIssues hits /linear/pending", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ issues: [] }));
      await api.fetchPendingIssues();
      expect(fetchMock).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
    });

    it("ingestIssues posts the given issueIds", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, started: ["a"], skipped: [] }));
      await api.ingestIssues(["a", "b"]);
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/linear/ingest");
      expect(JSON.parse(options.body)).toEqual({ issueIds: ["a", "b"] });
    });

    it("answerQuestions posts the given answers to the run", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, run: {} }));
      const answers = [{ questionId: "q1", answer: "yes" }];
      await api.answerQuestions("run-1", answers);
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/actions/answer-questions");
      expect(JSON.parse(options.body)).toEqual({ answers });
    });

    it("sendChatMessage posts the message to the run's chat endpoint", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ reply: "hi", durationMs: 10 }));
      await api.sendChatMessage("run-1", "hello");
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/chat");
      expect(JSON.parse(options.body)).toEqual({ message: "hello" });
    });
  });
});
