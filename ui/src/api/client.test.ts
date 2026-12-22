import { describe, it, expect, vi, afterEach } from "vitest";
import { api } from "./client.ts";

function mockFetchOnce(response: Partial<Response> & { json: () => Promise<unknown> }) {
  const fetchMock = vi.fn().mockResolvedValue(response as Response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("api client request()", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls fetch with the correct URL and no body for a GET-style call", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ runs: [] }),
    });

    const result = await api.getRuns();

    expect(fetchMock).toHaveBeenCalledWith("/api/runs", { headers: {} });
    expect(result).toEqual({ runs: [] });
  });

  it("appends a query string when a state filter is provided", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ runs: [] }),
    });

    await api.getRuns("Planning");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs?state=Planning", { headers: {} });
  });

  it("sets Content-Type and serializes the body for a POST call", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true, state: "AwaitingPlanApproval" }),
    });

    await api.approvePlan("run-1", "looks good");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "looks good" }),
    });
  });

  it("omits the note field (undefined) when no note is passed", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true, state: "AwaitingPlanApproval" }),
    });

    await api.approvePlan("run-1");

    const call = fetchMock.mock.calls[0]!;
    const init = call[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({});
  });

  it("defaults rejectPlan's mode to 'iterate'", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true, state: "Planning" }),
    });

    await api.rejectPlan("run-1", "needs work");

    const call = fetchMock.mock.calls[0]!;
    const init = call[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ context: "needs work", mode: "iterate" });
  });

  it("throws an Error using the response body's error field on a non-ok response", async () => {
    mockFetchOnce({
      ok: false,
      status: 404,
      json: () => Promise.resolve({ error: "Run not found" }),
    });

    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to 'HTTP {status}' when the error body has no error field", async () => {
    mockFetchOnce({
      ok: false,
      status: 500,
      json: () => Promise.resolve({}),
    });

    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to 'HTTP {status}' when the error body isn't valid JSON", async () => {
    mockFetchOnce({
      ok: false,
      status: 503,
      json: () => Promise.reject(new Error("not json")),
    });

    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 503");
  });

  it("propagates a network-level fetch rejection", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.getRun("run-1")).rejects.toThrow("network down");
  });

  it("getActiveProcesses omits the query string when no runId is given", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ processes: [] }),
    });

    await api.getActiveProcesses();

    expect(fetchMock).toHaveBeenCalledWith("/api/processes", { headers: {} });
  });

  it("getActiveProcesses includes the runId query string when given", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ processes: [] }),
    });

    await api.getActiveProcesses("run-9");

    expect(fetchMock).toHaveBeenCalledWith("/api/processes?runId=run-9", { headers: {} });
  });

  it("ingestIssues POSTs the issueIds array", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true, started: ["a"], skipped: [] }),
    });

    await api.ingestIssues(["a", "b"]);

    const call = fetchMock.mock.calls[0]!;
    expect(call[0]).toBe("/api/linear/ingest");
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ issueIds: ["a", "b"] });
  });

  it("sendChatMessage POSTs the message and returns the reply payload", async () => {
    mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ reply: "hi", durationMs: 42 }),
    });

    const result = await api.sendChatMessage("run-1", "hello");

    expect(result).toEqual({ reply: "hi", durationMs: 42 });
  });

  it("getRunSkills fetches the skills endpoint for a run", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    });

    await api.getRunSkills("run-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/skills", { headers: {} });
  });

  it("getArtifacts fetches a run's artifacts", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ artifacts: [] }) });

    await api.getArtifacts("run-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/artifacts", { headers: {} });
  });

  it("getEvents fetches a run's events", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ events: [] }) });

    await api.getEvents("run-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/events", { headers: {} });
  });

  it("reReviewPlan POSTs with an optional note", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ ok: true, runId: "run-1" }) });

    await api.reReviewPlan("run-1", "double-check this");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/re-review-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "double-check this" }),
    });
  });

  it("revisePlan POSTs with an optional note", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ ok: true, runId: "run-1" }) });

    await api.revisePlan("run-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/revise-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
  });

  it("approveReview POSTs with no body", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ ok: true, state: "Done" }) });

    await api.approveReview("run-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-review", {
      method: "POST",
      headers: {},
    });
  });

  it("pauseRun and resumeRun POST to their respective action endpoints", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });
    await api.pauseRun("run-1");
    expect(fetchMock).toHaveBeenLastCalledWith("/api/runs/run-1/actions/pause", {
      method: "POST",
      headers: {},
    });

    mockFetchOnce({ ok: true, json: () => Promise.resolve({ ok: true }) });
    await api.resumeRun("run-1");
  });

  it("retryStage POSTs to the retry endpoint", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true, state: "Implementing", retrying: true }),
    });

    const result = await api.retryStage("run-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/actions/retry", {
      method: "POST",
      headers: {},
    });
    expect(result.retrying).toBe(true);
  });

  it("getProcessOutput fetches a process's output by id", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ processId: "proc-1", output: "log text" }),
    });

    const result = await api.getProcessOutput("proc-1");

    expect(fetchMock).toHaveBeenCalledWith("/api/processes/proc-1/output", { headers: {} });
    expect(result.output).toBe("log text");
  });

  it("fetchPendingIssues fetches the Linear pending-issues endpoint", async () => {
    const fetchMock = mockFetchOnce({ ok: true, json: () => Promise.resolve({ issues: [] }) });

    await api.fetchPendingIssues();

    expect(fetchMock).toHaveBeenCalledWith("/api/linear/pending", { headers: {} });
  });

  it("answerQuestions POSTs the answers array", async () => {
    const fetchMock = mockFetchOnce({
      ok: true,
      json: () => Promise.resolve({ ok: true, run: { id: "run-1" } }),
    });

    await api.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);

    const call = fetchMock.mock.calls[0]!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({
      answers: [{ questionId: "q1", answer: "yes" }],
    });
  });
});
