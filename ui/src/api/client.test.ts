import { describe, it, expect, vi, beforeEach } from "vitest";
import { api } from "./client.ts";

function jsonResponse(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response;
}

function brokenJsonResponse(ok = false, status = 500) {
  return {
    ok,
    status,
    json: () => Promise.reject(new Error("invalid json")),
  } as unknown as Response;
}

describe("api client", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  describe("request() error handling (via getRuns)", () => {
    it("throws the server-provided error message on a non-ok response", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "boom" }, false, 400));

      await expect(api.getRuns()).rejects.toThrow("boom");
    });

    it("falls back to an HTTP status message when the body has no error field", async () => {
      fetchMock.mockResolvedValue(jsonResponse({}, false, 503));

      await expect(api.getRuns()).rejects.toThrow("HTTP 503");
    });

    it("falls back to an HTTP status message when res.json() itself rejects", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 502));

      await expect(api.getRuns()).rejects.toThrow("HTTP 502");
    });

    it("resolves with the parsed JSON body on a successful response", async () => {
      const runs = [{ id: "r1" }];
      fetchMock.mockResolvedValue(jsonResponse({ runs }));

      const result = await api.getRuns();
      expect(result).toEqual({ runs });
    });
  });

  describe("getRuns", () => {
    it("requests /api/runs with no query string when state is omitted", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      await api.getRuns();
      expect(fetchMock).toHaveBeenCalledWith("/api/runs", {
        headers: {},
      });
    });

    it("appends the state query param when provided", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
      await api.getRuns("Planning");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs?state=Planning", {
        headers: {},
      });
    });
  });

  describe("getRun", () => {
    it("requests /api/runs/:id and returns run/artifacts/events", async () => {
      const payload = { run: { id: "r1" }, artifacts: [], events: [] };
      fetchMock.mockResolvedValue(jsonResponse(payload));
      const result = await api.getRun("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1", { headers: {} });
      expect(result).toEqual(payload);
    });

    it("propagates the error message on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "not found" }, false, 404));
      await expect(api.getRun("missing")).rejects.toThrow("not found");
    });
  });

  describe("getRunSkills", () => {
    it("requests /api/runs/:id/skills", async () => {
      const payload = { injectedSkills: [], distillationDecision: null, distilledSkill: null };
      fetchMock.mockResolvedValue(jsonResponse(payload));
      const result = await api.getRunSkills("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/skills", { headers: {} });
      expect(result).toEqual(payload);
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.getRunSkills("r1")).rejects.toThrow("HTTP 500");
    });
  });

  describe("getArtifacts", () => {
    it("requests /api/runs/:id/artifacts", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ artifacts: [] }));
      const result = await api.getArtifacts("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/artifacts", { headers: {} });
      expect(result).toEqual({ artifacts: [] });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "nope" }, false, 400));
      await expect(api.getArtifacts("r1")).rejects.toThrow("nope");
    });
  });

  describe("getEvents", () => {
    it("requests /api/runs/:id/events", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ events: [] }));
      const result = await api.getEvents("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/events", { headers: {} });
      expect(result).toEqual({ events: [] });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.getEvents("r1")).rejects.toThrow("HTTP 500");
    });
  });

  describe("approvePlan", () => {
    it("POSTs with a note and sets Content-Type when a body is present", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
      const result = await api.approvePlan("r1", "looks good");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/approve-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: "looks good" }),
      });
      expect(result).toEqual({ ok: true, state: "Implementing" });
    });

    it("sends undefined note when omitted", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
      await api.approvePlan("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/approve-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: undefined }),
      });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "cannot approve" }, false, 409));
      await expect(api.approvePlan("r1")).rejects.toThrow("cannot approve");
    });
  });

  describe("rejectPlan", () => {
    it("defaults mode to 'iterate'", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "PlanRevision" }));
      await api.rejectPlan("r1", "needs work");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/reject-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ context: "needs work", mode: "iterate" }),
      });
    });

    it("passes through an explicit mode and omits an empty context", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "PlanRevision" }));
      await api.rejectPlan("r1", "", "fresh");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/reject-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ context: undefined, mode: "fresh" }),
      });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.rejectPlan("r1")).rejects.toThrow("HTTP 500");
    });
  });

  describe("reReviewPlan", () => {
    it("POSTs with a note", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));
      const result = await api.reReviewPlan("r1", "re-check");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/re-review-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: "re-check" }),
      });
      expect(result).toEqual({ ok: true, runId: "r1" });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "bad state" }, false, 409));
      await expect(api.reReviewPlan("r1")).rejects.toThrow("bad state");
    });
  });

  describe("revisePlan", () => {
    it("POSTs with a note", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));
      const result = await api.revisePlan("r1", "revise this");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/revise-plan", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ note: "revise this" }),
      });
      expect(result).toEqual({ ok: true, runId: "r1" });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.revisePlan("r1")).rejects.toThrow("HTTP 500");
    });
  });

  describe("approveReview", () => {
    it("POSTs with no body and no Content-Type header", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));
      const result = await api.approveReview("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/approve-review", {
        headers: {},
        method: "POST",
      });
      expect(result).toEqual({ ok: true, state: "Done" });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "denied" }, false, 403));
      await expect(api.approveReview("r1")).rejects.toThrow("denied");
    });
  });

  describe("pauseRun", () => {
    it("POSTs with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
      const result = await api.pauseRun("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/pause", {
        headers: {},
        method: "POST",
      });
      expect(result).toEqual({ ok: true });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.pauseRun("r1")).rejects.toThrow("HTTP 500");
    });
  });

  describe("resumeRun", () => {
    it("POSTs with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
      const result = await api.resumeRun("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/resume", {
        headers: {},
        method: "POST",
      });
      expect(result).toEqual({ ok: true });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "already running" }, false, 409));
      await expect(api.resumeRun("r1")).rejects.toThrow("already running");
    });
  });

  describe("retryStage", () => {
    it("POSTs with no body", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing", retrying: true }));
      const result = await api.retryStage("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/retry", {
        headers: {},
        method: "POST",
      });
      expect(result).toEqual({ ok: true, state: "Implementing", retrying: true });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.retryStage("r1")).rejects.toThrow("HTTP 500");
    });
  });

  describe("getActiveProcesses", () => {
    it("requests /api/processes with no query string when runId is omitted", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
      await api.getActiveProcesses();
      expect(fetchMock).toHaveBeenCalledWith("/api/processes", { headers: {} });
    });

    it("appends the runId query param when provided", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
      await api.getActiveProcesses("r1");
      expect(fetchMock).toHaveBeenCalledWith("/api/processes?runId=r1", { headers: {} });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "server error" }, false, 500));
      await expect(api.getActiveProcesses()).rejects.toThrow("server error");
    });
  });

  describe("getProcessOutput", () => {
    it("requests /api/processes/:id/output", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ processId: "p1", output: "hello" }));
      const result = await api.getProcessOutput("p1");
      expect(fetchMock).toHaveBeenCalledWith("/api/processes/p1/output", { headers: {} });
      expect(result).toEqual({ processId: "p1", output: "hello" });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 404));
      await expect(api.getProcessOutput("missing")).rejects.toThrow("HTTP 404");
    });
  });

  describe("fetchPendingIssues", () => {
    it("requests /api/linear/pending", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ issues: [] }));
      const result = await api.fetchPendingIssues();
      expect(fetchMock).toHaveBeenCalledWith("/api/linear/pending", { headers: {} });
      expect(result).toEqual({ issues: [] });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "linear down" }, false, 502));
      await expect(api.fetchPendingIssues()).rejects.toThrow("linear down");
    });
  });

  describe("ingestIssues", () => {
    it("POSTs the issueIds array", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, started: ["i1"], skipped: [] }));
      const result = await api.ingestIssues(["i1"]);
      expect(fetchMock).toHaveBeenCalledWith("/api/linear/ingest", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ issueIds: ["i1"] }),
      });
      expect(result).toEqual({ ok: true, started: ["i1"], skipped: [] });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.ingestIssues(["i1"])).rejects.toThrow("HTTP 500");
    });
  });

  describe("answerQuestions", () => {
    it("POSTs the answers array", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ ok: true, run: { id: "r1" } }));
      const answers = [{ questionId: "q1", answer: "a1" }];
      const result = await api.answerQuestions("r1", answers);
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/answer-questions", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ answers }),
      });
      expect(result).toEqual({ ok: true, run: { id: "r1" } });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ error: "bad questionId" }, false, 400));
      await expect(api.answerQuestions("r1", [])).rejects.toThrow("bad questionId");
    });
  });

  describe("sendChatMessage", () => {
    it("POSTs the chat message", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ reply: "hi", durationMs: 10 }));
      const result = await api.sendChatMessage("r1", "hello");
      expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/chat", {
        headers: { "Content-Type": "application/json" },
        method: "POST",
        body: JSON.stringify({ message: "hello" }),
      });
      expect(result).toEqual({ reply: "hi", durationMs: 10 });
    });

    it("throws on failure", async () => {
      fetchMock.mockResolvedValue(brokenJsonResponse(false, 500));
      await expect(api.sendChatMessage("r1", "hello")).rejects.toThrow("HTTP 500");
    });
  });
});
