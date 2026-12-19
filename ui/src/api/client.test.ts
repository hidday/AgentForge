import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api } from "./client.ts";

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe("api client", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("GET requests", () => {
    it("getRuns requests /api/runs with no query string when no filter is given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      const result = await api.getRuns();

      expect(fetchMock).toHaveBeenCalledWith("/api/runs", { headers: {} });
      expect(result).toEqual({ runs: [] });
    });

    it("getRuns appends a state query param when a filter is given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      await api.getRuns("Done");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs?state=Done", { headers: {} });
    });

    it("getRun requests /api/runs/:id and returns the parsed body", async () => {
      const body = { run: { id: "run-1" }, artifacts: [], events: [] };
      fetchMock.mockResolvedValue(jsonResponse(body));

      const result = await api.getRun("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1", { headers: {} });
      expect(result).toEqual(body);
    });

    it("getRunSkills requests /api/runs/:id/skills", async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
      );
      await api.getRunSkills("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/skills", { headers: {} });
    });

    it("getArtifacts requests /api/runs/:id/artifacts", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ artifacts: [] }));
      await api.getArtifacts("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/artifacts", { headers: {} });
    });

    it("getEvents requests /api/runs/:id/events", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ events: [] }));
      await api.getEvents("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/events", { headers: {} });
    });

    it("getActiveProcesses requests /api/processes with no query string when runId is omitted", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
      await api.getActiveProcesses();

      expect(fetchMock).toHaveBeenCalledWith("/api/processes", { headers: {} });
    });

    it("getActiveProcesses appends a runId query param when given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
      await api.getActiveProcesses("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/processes?runId=run-1", { headers: {} });
    });

    it("getProcessOutput requests /api/processes/:id/output", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processId: "p1", output: "" }));
      await api.getProcessOutput("p1");

      expect(fetchMock).toHaveBeenCalledWith("/api/processes/p1/output", { headers: {} });
    });

    it("fetchPendingIssues requests /api/linear/pending", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ issues: [] }));
      await api.fetchPendingIssues();

      expect(fetchMock).toHaveBeenCalledWith("/api/linear/pending", { headers: {} });
    });
  });

  describe("POST requests", () => {
    it("approvePlan posts a note when given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
      await api.approvePlan("run-1", "looks good");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: "looks good" }),
      });
    });

    it("approvePlan omits the note field when not given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
      await api.approvePlan("run-1");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/approve-plan",
        expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
      );
    });

    it("rejectPlan defaults mode to 'iterate' when not given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "PlanRevision" }));
      await api.rejectPlan("run-1", "needs work");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/reject-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ context: "needs work", mode: "iterate" }),
      });
    });

    it("rejectPlan omits the context field when not given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "PlanRevision" }));
      await api.rejectPlan("run-1");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/reject-plan",
        expect.objectContaining({
          body: JSON.stringify({ context: undefined, mode: "iterate" }),
        }),
      );
    });

    it("rejectPlan passes through an explicit mode", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "PlanRevision" }));
      await api.rejectPlan("run-1", "start over", "fresh");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/reject-plan",
        expect.objectContaining({
          body: JSON.stringify({ context: "start over", mode: "fresh" }),
        }),
      );
    });

    it("reReviewPlan posts to /actions/re-review-plan", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
      await api.reReviewPlan("run-1", "note");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/re-review-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: "note" }),
      });
    });

    it("reReviewPlan omits the note field when not given", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
      await api.reReviewPlan("run-1");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/re-review-plan",
        expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
      );
    });

    it("revisePlan posts to /actions/revise-plan", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
      await api.revisePlan("run-1");

      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/actions/revise-plan",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("approveReview posts with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));
      await api.approveReview("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-review", {
        headers: {},
        method: "POST",
      });
    });

    it("pauseRun posts with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
      await api.pauseRun("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/pause", {
        headers: {},
        method: "POST",
      });
    });

    it("resumeRun posts with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
      await api.resumeRun("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/resume", {
        headers: {},
        method: "POST",
      });
    });

    it("retryStage posts with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing", retrying: true }));
      await api.retryStage("run-1");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/retry", {
        headers: {},
        method: "POST",
      });
    });

    it("ingestIssues posts the issueIds array", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, started: [], skipped: [] }));
      await api.ingestIssues(["a", "b"]);

      expect(fetchMock).toHaveBeenCalledWith("/api/linear/ingest", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ issueIds: ["a", "b"] }),
      });
    });

    it("answerQuestions posts the run id and answers array", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, run: {} }));
      const answers = [{ questionId: "q1", answer: "yes" }];
      await api.answerQuestions("run-1", answers);

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/answer-questions", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ answers }),
      });
    });

    it("sendChatMessage posts the message and returns the reply", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ reply: "hi", durationMs: 10 }));
      const result = await api.sendChatMessage("run-1", "hello");

      expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/chat", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ message: "hello" }),
      });
      expect(result).toEqual({ reply: "hi", durationMs: 10 });
    });
  });

  describe("error handling", () => {
    it("throws the server-provided error message on a non-2xx response", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "Run not found" }, false, 404));

      await expect(api.getRun("missing")).rejects.toThrow("Run not found");
    });

    it("falls back to an 'HTTP <status>' message when the error body has no error field", async () => {
      fetchMock.mockResolvedValue(jsonResponse({}, false, 500));

      await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
    });

    it("falls back to an 'HTTP <status>' message when the error body is not valid JSON", async () => {
      const res = {
        ok: false,
        status: 503,
        json: vi.fn().mockRejectedValue(new Error("invalid json")),
      } as unknown as Response;
      fetchMock.mockResolvedValue(res);

      await expect(api.getRun("run-1")).rejects.toThrow("HTTP 503");
    });

    it("propagates a network failure from fetch itself", async () => {
      fetchMock.mockRejectedValue(new Error("network down"));

      await expect(api.getRuns()).rejects.toThrow("network down");
    });
  });
});
