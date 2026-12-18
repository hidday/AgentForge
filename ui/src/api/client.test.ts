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

  it("GETs runs without a state filter and returns the parsed body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));
    const result = await api.getRuns();
    expect(fetch).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ headers: {} }));
    expect(result).toEqual({ runs: [] });
  });

  it("GETs runs with a state query param when provided", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));
    await api.getRuns("Done");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs?state=Done",
      expect.objectContaining({ headers: {} }),
    );
  });

  it("sends a JSON content-type header and serialized body on POST actions with a body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Done" }),
    );
    await api.approvePlan("run-1", "looks good");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/approve-plan",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "looks good" }),
      }),
    );
  });

  it("omits the note field (undefined) when no note is passed to approvePlan", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Done" }),
    );
    await api.approvePlan("run-1");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({});
  });

  it("defaults rejectPlan's mode to 'iterate'", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );
    await api.rejectPlan("run-1", "needs work");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ context: "needs work", mode: "iterate" });
  });

  it("omits the context field when rejectPlan is called with no context", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );
    await api.rejectPlan("run-1");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ mode: "iterate" });
  });

  it("omits the note field when reReviewPlan is called with no note", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
    await api.reReviewPlan("run-1");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({});
  });

  it("passes through an explicit rejectPlan mode", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );
    await api.rejectPlan("run-1", "start over", "fresh");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ context: "start over", mode: "fresh" });
  });

  it("POSTs actions with no body argument at all (e.g. approveReview)", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));
    await api.approveReview("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/approve-review",
      expect.objectContaining({ method: "POST", headers: {} }),
    );
  });

  it("GETs active processes without a runId filter", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));
    await api.getActiveProcesses();
    expect(fetch).toHaveBeenCalledWith("/api/processes", expect.anything());
  });

  it("GETs active processes with a runId filter", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));
    await api.getActiveProcesses("run-7");
    expect(fetch).toHaveBeenCalledWith("/api/processes?runId=run-7", expect.anything());
  });

  it("POSTs ingestIssues with the serialized issueIds array", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, started: ["a"], skipped: [] }),
    );
    await api.ingestIssues(["a", "b"]);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ issueIds: ["a", "b"] });
  });

  it("throws the error message from the response body when the request fails", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ error: "Run not found" }, false, 404),
    );
    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to an 'HTTP <status>' message when the error body has no error field", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({}, false, 500));
    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an 'HTTP <status>' message when the error body isn't valid JSON", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 503,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response);
    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 503");
  });

  it("sendChatMessage posts the message and returns the reply", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ reply: "hi", durationMs: 5 }),
    );
    const result = await api.sendChatMessage("run-1", "hello");
    expect(result).toEqual({ reply: "hi", durationMs: 5 });
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toBe("/api/runs/run-1/chat");
    expect(JSON.parse(call[1].body)).toEqual({ message: "hello" });
  });

  it("answerQuestions posts the answers array", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, run: {} }),
    );
    await api.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ answers: [{ questionId: "q1", answer: "yes" }] });
  });

  it("fetchPendingIssues GETs the linear pending endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ issues: [] }));
    await api.fetchPendingIssues();
    expect(fetch).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
  });

  it("getProcessOutput GETs the process output endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processId: "p1", output: "log" }),
    );
    const result = await api.getProcessOutput("p1");
    expect(result).toEqual({ processId: "p1", output: "log" });
  });

  it("retryStage POSTs to the retry action and returns the result", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing", retrying: true }),
    );
    const result = await api.retryStage("run-1");
    expect(result).toEqual({ ok: true, state: "Implementing", retrying: true });
  });

  it("pauseRun and resumeRun POST to their respective action endpoints", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));
    await api.pauseRun("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/pause",
      expect.objectContaining({ method: "POST" }),
    );
    await api.resumeRun("run-1");
    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/resume",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("reReviewPlan and revisePlan POST with an optional note", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
    await api.reReviewPlan("run-1", "check again");
    let call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(call[1].body)).toEqual({ note: "check again" });

    await api.revisePlan("run-1");
    call = (fetch as ReturnType<typeof vi.fn>).mock.calls[1];
    expect(JSON.parse(call[1].body)).toEqual({});
  });

  it("getRunSkills, getArtifacts, and getEvents GET their respective endpoints", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    );
    await api.getRunSkills("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/skills", expect.anything());

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ artifacts: [] }));
    await api.getArtifacts("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/artifacts", expect.anything());

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ events: [] }));
    await api.getEvents("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/events", expect.anything());
  });
});
