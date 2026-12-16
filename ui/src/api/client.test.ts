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
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("getRuns requests /api/runs with no query string when no state filter is given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ runs: [] }),
    );
    await api.getRuns();
    expect(fetch).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ headers: {} }));
  });

  it("getRuns appends ?state= when a state filter is given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ runs: [] }),
    );
    await api.getRuns("AwaitingPlanApproval");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs?state=AwaitingPlanApproval",
      expect.anything(),
    );
  });

  it("getRun requests the run detail endpoint", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ run: {}, artifacts: [], events: [] }),
    );
    const result = await api.getRun("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1", expect.anything());
    expect(result).toEqual({ run: {}, artifacts: [], events: [] });
  });

  it("getRunSkills requests the run skills endpoint", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    );
    await api.getRunSkills("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/skills", expect.anything());
  });

  it("getArtifacts requests the artifacts endpoint", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ artifacts: [] }),
    );
    await api.getArtifacts("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/artifacts", expect.anything());
  });

  it("getEvents requests the events endpoint", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ events: [] }),
    );
    await api.getEvents("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/events", expect.anything());
  });

  it("approvePlan POSTs with a note when given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing" }),
    );
    await api.approvePlan("run-1", "go ahead");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(options.method).toBe("POST");
    expect(JSON.parse(options.body)).toEqual({ note: "go ahead" });
    expect(options.headers["Content-Type"]).toBe("application/json");
  });

  it("approvePlan sends undefined note when none is given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing" }),
    );
    await api.approvePlan("run-1");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({});
  });

  it("rejectPlan defaults mode to 'iterate' and omits empty context", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );
    await api.rejectPlan("run-1");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ mode: "iterate" });
  });

  it("rejectPlan forwards an explicit context and mode", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );
    await api.rejectPlan("run-1", "needs more detail", "fresh");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ context: "needs more detail", mode: "fresh" });
  });

  it("reReviewPlan POSTs to the re-review-plan action", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, runId: "run-1" }),
    );
    await api.reReviewPlan("run-1", "note");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/re-review-plan",
      expect.objectContaining({ method: "POST" }),
    );
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ note: "note" });
  });

  it("reReviewPlan omits the note field when no note is given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, runId: "run-1" }),
    );
    await api.reReviewPlan("run-1");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({});
  });

  it("revisePlan POSTs to the revise-plan action", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, runId: "run-1" }),
    );
    await api.revisePlan("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/revise-plan",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("approveReview POSTs with no body", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Done" }),
    );
    await api.approveReview("run-1");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(options.method).toBe("POST");
    expect(options.body).toBeUndefined();
    // No body means no Content-Type header should have been set.
    expect(options.headers).toEqual({});
  });

  it("pauseRun POSTs to the pause action", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));
    await api.pauseRun("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/pause",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("resumeRun POSTs to the resume action", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));
    await api.resumeRun("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/resume",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("retryStage POSTs to the retry action", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing", retrying: true }),
    );
    await api.retryStage("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/retry",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("getActiveProcesses requests without a query string when no runId is given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processes: [] }),
    );
    await api.getActiveProcesses();
    expect(fetch).toHaveBeenCalledWith("/api/processes", expect.anything());
  });

  it("getActiveProcesses appends ?runId= when given", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processes: [] }),
    );
    await api.getActiveProcesses("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/processes?runId=run-1", expect.anything());
  });

  it("getProcessOutput requests the process output endpoint", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processId: "p1", output: "hi" }),
    );
    await api.getProcessOutput("p1");
    expect(fetch).toHaveBeenCalledWith("/api/processes/p1/output", expect.anything());
  });

  it("fetchPendingIssues requests the pending Linear issues endpoint", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ issues: [] }),
    );
    await api.fetchPendingIssues();
    expect(fetch).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
  });

  it("ingestIssues POSTs the issueIds array", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, started: ["a"], skipped: [] }),
    );
    await api.ingestIssues(["a", "b"]);
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ issueIds: ["a", "b"] });
  });

  it("answerQuestions POSTs the answers array", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, run: {} }),
    );
    await api.answerQuestions("run-1", [{ questionId: "q1", answer: "a1" }]);
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ answers: [{ questionId: "q1", answer: "a1" }] });
  });

  it("sendChatMessage POSTs the message", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ reply: "hi", durationMs: 10 }),
    );
    const result = await api.sendChatMessage("run-1", "hello agent");
    const [, options] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(options.body)).toEqual({ message: "hello agent" });
    expect(result).toEqual({ reply: "hi", durationMs: 10 });
  });

  it("throws the server-provided error message when the response is not ok", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ error: "Run not found" }, false, 404),
    );
    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to an 'HTTP <status>' message when the error body has no error field", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({}, false, 500),
    );
    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an 'HTTP <status>' message when the error body cannot be parsed as JSON", async () => {
    (fetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 502,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response);
    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 502");
  });
});
