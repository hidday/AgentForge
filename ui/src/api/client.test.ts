import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api } from "./client.ts";

type FetchMock = ReturnType<typeof vi.fn>;

describe("api client", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    globalThis.fetch = vi.fn() as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function mockOk(body: unknown) {
    (globalThis.fetch as FetchMock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => body,
    });
  }

  function mockError(status: number, body: unknown = {}) {
    (globalThis.fetch as FetchMock).mockResolvedValue({
      ok: false,
      status,
      json: async () => body,
    });
  }

  it("GET requests omit a Content-Type header", async () => {
    mockOk({ runs: [] });
    await api.getRuns();
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect((options.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
  });

  it("getRuns requests the base path with no filter", async () => {
    mockOk({ runs: [] });
    await api.getRuns();
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs", expect.anything());
  });

  it("getRuns appends the state filter as a query param", async () => {
    mockOk({ runs: [] });
    await api.getRuns("Planning");
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs?state=Planning", expect.anything());
  });

  it("getRun requests /runs/:id", async () => {
    mockOk({ run: {}, artifacts: [], events: [] });
    await api.getRun("run-1");
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs/run-1", expect.anything());
  });

  it("POST requests set a JSON Content-Type header and serialize the body", async () => {
    mockOk({ ok: true, state: "Implementing" });
    await api.approvePlan("run-1", "looks good");
    const [url, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/runs/run-1/actions/approve-plan");
    expect(options.method).toBe("POST");
    expect((options.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(options.body as string)).toEqual({ note: "looks good" });
  });

  it("omits an empty note rather than sending an empty string", async () => {
    mockOk({ ok: true, state: "Implementing" });
    await api.approvePlan("run-1");
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options.body as string)).toEqual({});
  });

  it("rejectPlan defaults mode to 'iterate'", async () => {
    mockOk({ ok: true, state: "Planning" });
    await api.rejectPlan("run-1", "feedback");
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options.body as string)).toEqual({ context: "feedback", mode: "iterate" });
  });

  it("rejectPlan forwards an explicit mode", async () => {
    mockOk({ ok: true, state: "Planning" });
    await api.rejectPlan("run-1", "feedback", "fresh");
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options.body as string)).toEqual({ context: "feedback", mode: "fresh" });
  });

  it("pauseRun POSTs with no body", async () => {
    mockOk({ ok: true });
    await api.pauseRun("run-1");
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/pause", {
      headers: {},
      method: "POST",
    });
  });

  it("getActiveProcesses omits the runId filter when not provided", async () => {
    mockOk({ processes: [] });
    await api.getActiveProcesses();
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/processes", expect.anything());
  });

  it("getActiveProcesses includes the runId filter when provided", async () => {
    mockOk({ processes: [] });
    await api.getActiveProcesses("run-1");
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/processes?runId=run-1", expect.anything());
  });

  it("ingestIssues posts the issueIds array", async () => {
    mockOk({ ok: true, started: ["a"], skipped: [] });
    await api.ingestIssues(["a", "b"]);
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options.body as string)).toEqual({ issueIds: ["a", "b"] });
  });

  it("answerQuestions posts the answers array", async () => {
    mockOk({ ok: true, run: {} });
    await api.answerQuestions("run-1", [{ questionId: "q1", answer: "a" }]);
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options.body as string)).toEqual({
      answers: [{ questionId: "q1", answer: "a" }],
    });
  });

  it("sendChatMessage posts the message", async () => {
    mockOk({ reply: "hi", durationMs: 10 });
    await api.sendChatMessage("run-1", "hello");
    const [, options] = (globalThis.fetch as FetchMock).mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(options.body as string)).toEqual({ message: "hello" });
  });

  it("resolves with the parsed JSON body on success", async () => {
    mockOk({ runs: [{ id: "run-1" }] });
    const result = await api.getRuns();
    expect(result).toEqual({ runs: [{ id: "run-1" }] });
  });

  it("throws the server-provided error message on a non-2xx response", async () => {
    mockError(400, { error: "Invalid state transition" });
    await expect(api.approvePlan("run-1")).rejects.toThrow("Invalid state transition");
  });

  it("falls back to an HTTP status message when the error body has no 'error' field", async () => {
    mockError(500, {});
    await expect(api.approvePlan("run-1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an HTTP status message when the error body is not valid JSON", async () => {
    (globalThis.fetch as FetchMock).mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error("not json");
      },
    });
    await expect(api.approvePlan("run-1")).rejects.toThrow("HTTP 502");
  });

  it("fetchPendingIssues requests the linear pending endpoint", async () => {
    mockOk({ issues: [] });
    await api.fetchPendingIssues();
    expect(globalThis.fetch).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
  });

  it("hits the documented endpoints for the remaining simple actions", async () => {
    mockOk({});
    await api.retryStage("run-1");
    await api.approveReview("run-1");
    await api.reReviewPlan("run-1", "n");
    await api.revisePlan("run-1", "n");
    await api.getRunSkills("run-1");
    await api.getArtifacts("run-1");
    await api.getEvents("run-1");
    await api.getProcessOutput("proc-1");
    await api.resumeRun("run-1");

    const urls = (globalThis.fetch as FetchMock).mock.calls.map((c) => c[0]);
    expect(urls).toEqual([
      "/api/runs/run-1/actions/retry",
      "/api/runs/run-1/actions/approve-review",
      "/api/runs/run-1/actions/re-review-plan",
      "/api/runs/run-1/actions/revise-plan",
      "/api/runs/run-1/skills",
      "/api/runs/run-1/artifacts",
      "/api/runs/run-1/events",
      "/api/processes/proc-1/output",
      "/api/runs/run-1/actions/resume",
    ]);
  });
});
