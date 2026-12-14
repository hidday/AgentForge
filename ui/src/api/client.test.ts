import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api } from "./client";

function mockFetchOnce(response: {
  ok: boolean;
  status?: number;
  json?: () => Promise<unknown>;
}) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: response.ok,
    status: response.status ?? (response.ok ? 200 : 500),
    json: response.json ?? (async () => ({})),
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("request() success path", () => {
    it("resolves with the parsed JSON body on an ok response", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ runs: [{ id: "run-1" }] }),
      });

      const result = await api.getRuns();

      expect(result).toEqual({ runs: [{ id: "run-1" }] });
      expect(fetchMock).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ headers: {} }));
    });

    it("does not set a Content-Type header when no body is sent", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true }) });

      await api.pauseRun("run-1");

      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers).toEqual({});
      expect(options.method).toBe("POST");
    });

    it("sets Content-Type: application/json when a body is sent", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "x" }) });

      await api.approvePlan("run-1", "looks good");

      const [, options] = fetchMock.mock.calls[0];
      expect(options.headers).toEqual({ "Content-Type": "application/json" });
      expect(options.body).toBe(JSON.stringify({ note: "looks good" }));
    });
  });

  describe("request() error path", () => {
    it("throws the server-provided error message on a non-ok response", async () => {
      mockFetchOnce({
        ok: false,
        status: 400,
        json: async () => ({ error: "invalid state transition" }),
      });

      await expect(api.pauseRun("run-1")).rejects.toThrow("invalid state transition");
    });

    it("falls back to 'HTTP <status>' when the error body has no error field", async () => {
      mockFetchOnce({ ok: false, status: 500, json: async () => ({}) });

      await expect(api.pauseRun("run-1")).rejects.toThrow("HTTP 500");
    });

    it("falls back to 'HTTP <status>' when the error body isn't valid JSON", async () => {
      mockFetchOnce({
        ok: false,
        status: 503,
        json: async () => {
          throw new Error("not json");
        },
      });

      await expect(api.pauseRun("run-1")).rejects.toThrow("HTTP 503");
    });

    it("propagates a network failure (fetch rejection) without swallowing it", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockRejectedValue(new Error("network unreachable")),
      );

      await expect(api.getRuns()).rejects.toThrow("network unreachable");
    });
  });

  describe("URL and query-param construction", () => {
    it("getRuns() omits the query string when no state filter is given", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ runs: [] }) });
      await api.getRuns();
      expect(fetchMock.mock.calls[0][0]).toBe("/api/runs");
    });

    it("getRuns(state) appends ?state=<value>", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ runs: [] }) });
      await api.getRuns("Implementing");
      expect(fetchMock.mock.calls[0][0]).toBe("/api/runs?state=Implementing");
    });

    it("getActiveProcesses() omits the query string when no runId is given", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ processes: [] }) });
      await api.getActiveProcesses();
      expect(fetchMock.mock.calls[0][0]).toBe("/api/processes");
    });

    it("getActiveProcesses(runId) appends ?runId=<value>", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ processes: [] }) });
      await api.getActiveProcesses("run-42");
      expect(fetchMock.mock.calls[0][0]).toBe("/api/processes?runId=run-42");
    });

    it("getRun(id) builds the nested resource path", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ run: {}, artifacts: [], events: [] }),
      });
      await api.getRun("run-7");
      expect(fetchMock.mock.calls[0][0]).toBe("/api/runs/run-7");
    });
  });

  describe("body serialization for optional fields", () => {
    it("approvePlan() coalesces an empty-string note to undefined", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "x" }) });
      await api.approvePlan("run-1", "");
      const [, options] = fetchMock.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({ note: undefined });
    });

    it("rejectPlan() defaults mode to 'iterate' and coalesces empty context", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "x" }) });
      await api.rejectPlan("run-1", "");
      const [, options] = fetchMock.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({ context: undefined, mode: "iterate" });
    });

    it("rejectPlan() forwards an explicit 'fresh' mode and context", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "x" }) });
      await api.rejectPlan("run-1", "start over", "fresh");
      const [, options] = fetchMock.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({ context: "start over", mode: "fresh" });
    });

    it("ingestIssues() sends the issueIds array as-is, including empty arrays", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ ok: true, started: [], skipped: [] }),
      });
      await api.ingestIssues([]);
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/linear/ingest");
      expect(options.method).toBe("POST");
      expect(JSON.parse(options.body)).toEqual({ issueIds: [] });
    });

    it("answerQuestions() sends the answers array verbatim", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, run: {} }) });
      const answers = [{ questionId: "q1", answer: "yes" }];
      await api.answerQuestions("run-1", answers);
      const [, options] = fetchMock.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({ answers });
    });

    it("sendChatMessage() posts to the run's chat endpoint with the message body", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ reply: "hi", durationMs: 12 }),
      });
      await api.sendChatMessage("run-1", "hello");
      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("/api/runs/run-1/chat");
      expect(JSON.parse(options.body)).toEqual({ message: "hello" });
    });
  });

  describe("remaining GET/POST actions", () => {
    it("getRunSkills() hits the per-run skills endpoint", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
      });
      await api.getRunSkills("run-1");
      expect(fetchMock.mock.calls[0][0]).toBe("/api/runs/run-1/skills");
    });

    it("getArtifacts() and getEvents() hit their respective sub-resources", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ artifacts: [] }) });
      await api.getArtifacts("run-1");
      expect(fetchMock.mock.calls[0][0]).toBe("/api/runs/run-1/artifacts");

      mockFetchOnce({ ok: true, json: async () => ({ events: [] }) });
      await api.getEvents("run-1");
    });

    it("retryStage() and resumeRun() issue POSTs with no body", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ ok: true, state: "x", retrying: true }),
      });
      await api.retryStage("run-1");
      expect(fetchMock.mock.calls[0]).toEqual([
        "/api/runs/run-1/actions/retry",
        { headers: {}, method: "POST" },
      ]);

      const resumeFetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true }) });
      await api.resumeRun("run-1");
      expect(resumeFetchMock.mock.calls[0]).toEqual([
        "/api/runs/run-1/actions/resume",
        { headers: {}, method: "POST" },
      ]);
    });

    it("approveReview() posts with no body", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, state: "x" }) });
      await api.approveReview("run-1");
      expect(fetchMock.mock.calls[0]).toEqual([
        "/api/runs/run-1/actions/approve-review",
        { headers: {}, method: "POST" },
      ]);
    });

    it("getProcessOutput() and fetchPendingIssues() build their fixed paths", async () => {
      const fetchMock = mockFetchOnce({
        ok: true,
        json: async () => ({ processId: "p1", output: "log" }),
      });
      await api.getProcessOutput("p1");
      expect(fetchMock.mock.calls[0][0]).toBe("/api/processes/p1/output");

      mockFetchOnce({ ok: true, json: async () => ({ issues: [] }) });
      await api.fetchPendingIssues();
    });

    it("reReviewPlan() and revisePlan() post an optional note", async () => {
      const fetchMock = mockFetchOnce({ ok: true, json: async () => ({ ok: true, runId: "run-1" }) });
      await api.reReviewPlan("run-1", "note");
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ note: "note" });

      const fetchMockNoNote = mockFetchOnce({ ok: true, json: async () => ({ ok: true, runId: "run-1" }) });
      await api.reReviewPlan("run-1", "");
      expect(JSON.parse(fetchMockNoNote.mock.calls[0][1].body)).toEqual({ note: undefined });

      const fetchMock2 = mockFetchOnce({ ok: true, json: async () => ({ ok: true, runId: "run-1" }) });
      await api.revisePlan("run-1");
      expect(JSON.parse(fetchMock2.mock.calls[0][1].body)).toEqual({ note: undefined });
    });
  });
});
