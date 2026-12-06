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
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GET requests omit the Content-Type header and hit the plain path", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
    await api.getRuns();
    expect(fetchMock).toHaveBeenCalledWith("/api/runs", { headers: {} });
  });

  it("appends a state query param only when provided", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ runs: [] }));
    await api.getRuns("Planning");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs?state=Planning", { headers: {} });
  });

  it("resolves with the parsed JSON body on success", async () => {
    const run = { id: "r1" };
    fetchMock.mockResolvedValue(jsonResponse({ run, artifacts: [], events: [] }));
    const result = await api.getRun("r1");
    expect(result).toEqual({ run, artifacts: [], events: [] });
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1", { headers: {} });
  });

  it("sets Content-Type and serializes the body for POST requests", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
    await api.approvePlan("r1", "do this carefully");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/approve-plan", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify({ note: "do this carefully" }),
    });
  });

  it("omits the note from the body when an empty string is passed", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
    await api.approvePlan("r1", "");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/approve-plan",
      expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
    );
  });

  it("defaults rejectPlan's mode to 'iterate'", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));
    await api.rejectPlan("r1", "needs work");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: "needs work", mode: "iterate" }),
      }),
    );
  });

  it("omits the context from rejectPlan's body when an empty string is passed", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));
    await api.rejectPlan("r1", "");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: undefined, mode: "iterate" }),
      }),
    );
  });

  it("passes an explicit rejectPlan mode through unchanged", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));
    await api.rejectPlan("r1", "start over", "fresh");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: "start over", mode: "fresh" }),
      }),
    );
  });

  it("appends a runId query param to getActiveProcesses only when provided", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ processes: [] }));
    await api.getActiveProcesses();
    expect(fetchMock).toHaveBeenCalledWith("/api/processes", { headers: {} });

    await api.getActiveProcesses("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/processes?runId=r1", { headers: {} });
  });

  it("throws the server-provided error message when the response is not ok", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Run not found" }, false, 404));
    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to an HTTP status message when the error body has no 'error' field", async () => {
    fetchMock.mockResolvedValue(jsonResponse({}, false, 500));
    await expect(api.getRun("r1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an HTTP status message when the error body is not valid JSON", async () => {
    const res = {
      ok: false,
      status: 503,
      json: vi.fn().mockRejectedValue(new Error("invalid json")),
    } as unknown as Response;
    fetchMock.mockResolvedValue(res);
    await expect(api.getRun("r1")).rejects.toThrow("HTTP 503");
  });

  it("serializes issueIds for ingestIssues", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, started: ["a"], skipped: [] }));
    await api.ingestIssues(["a", "b"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/linear/ingest",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ issueIds: ["a", "b"] }),
      }),
    );
  });

  it("serializes answers for answerQuestions", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, run: {} }));
    const answers = [{ questionId: "q1", answer: "yes" }];
    await api.answerQuestions("r1", answers);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/answer-questions",
      expect.objectContaining({ body: JSON.stringify({ answers }) }),
    );
  });

  it("sends the chat message and returns the reply", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ reply: "hi", durationMs: 42 }));
    const result = await api.sendChatMessage("r1", "hello");
    expect(result).toEqual({ reply: "hi", durationMs: 42 });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/chat",
      expect.objectContaining({ body: JSON.stringify({ message: "hello" }) }),
    );
  });

  it("requests process output by process id", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ processId: "p1", output: "log lines" }));
    const result = await api.getProcessOutput("p1");
    expect(result).toEqual({ processId: "p1", output: "log lines" });
    expect(fetchMock).toHaveBeenCalledWith("/api/processes/p1/output", { headers: {} });
  });

  it("fetches pending linear issues", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ issues: [] }));
    await api.fetchPendingIssues();
    expect(fetchMock).toHaveBeenCalledWith("/api/linear/pending", { headers: {} });
  });

  it("requests run skills by run id", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    );
    await api.getRunSkills("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/skills", { headers: {} });
  });

  it("sends simple no-body POST actions without a Content-Type header", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "AIReview" }));
    await api.approveReview("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/approve-review", {
      headers: {},
      method: "POST",
    });
  });

  it("pauses and resumes a run", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));
    await api.pauseRun("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/pause", {
      headers: {},
      method: "POST",
    });
    await api.resumeRun("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/resume", {
      headers: {},
      method: "POST",
    });
  });

  it("retries a stage", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, state: "Implementing", retrying: true }));
    const result = await api.retryStage("r1");
    expect(result.retrying).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/actions/retry", {
      headers: {},
      method: "POST",
    });
  });

  it("gets artifacts and events for a run", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ artifacts: [] }));
    await api.getArtifacts("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/artifacts", { headers: {} });

    fetchMock.mockResolvedValue(jsonResponse({ events: [] }));
    await api.getEvents("r1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/r1/events", { headers: {} });
  });

  it("re-reviews and revises a plan with an optional note", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));
    await api.reReviewPlan("r1", "please check again");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/re-review-plan",
      expect.objectContaining({ body: JSON.stringify({ note: "please check again" }) }),
    );

    await api.revisePlan("r1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/revise-plan",
      expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
    );
  });

  it("omits the note from reReviewPlan's body when none is given", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));
    await api.reReviewPlan("r1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/re-review-plan",
      expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
    );
  });

  it("passes an explicit note through revisePlan's body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));
    await api.revisePlan("r1", "tighten the rollout step");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/r1/actions/revise-plan",
      expect.objectContaining({ body: JSON.stringify({ note: "tighten the rollout step" }) }),
    );
  });
});
