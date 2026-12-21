import { describe, it, expect, vi, beforeEach } from "vitest";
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

  it("getRuns fetches without a query string when no state is given", async () => {
    const runs = [{ id: "r1" }];
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs }));

    const result = await api.getRuns();

    expect(fetch).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ headers: {} }));
    expect(result).toEqual({ runs });
  });

  it("getRuns appends the state query param when provided", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));

    await api.getRuns("Done");

    expect(fetch).toHaveBeenCalledWith("/api/runs?state=Done", expect.anything());
  });

  it("getRun requests the run detail endpoint", async () => {
    const payload = { run: { id: "r1" }, artifacts: [], events: [] };
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(payload));

    const result = await api.getRun("r1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/r1", expect.anything());
    expect(result).toEqual(payload);
  });

  it("sets Content-Type header and JSON body for POST requests", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));

    await api.approvePlan("r1", "do it carefully");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/approve-plan",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "do it carefully" }),
      }),
    );
  });

  it("omits the note field when approvePlan is called without one", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));

    await api.approvePlan("r1");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/approve-plan",
      expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
    );
  });

  it("rejectPlan defaults mode to 'iterate'", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));

    await api.rejectPlan("r1");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: undefined, mode: "iterate" }),
      }),
    );
  });

  it("rejectPlan forwards an explicit mode and context", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Planning" }));

    await api.rejectPlan("r1", "needs rework", "fresh");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: "needs rework", mode: "fresh" }),
      }),
    );
  });

  it("getActiveProcesses omits query string when runId is not given", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));

    await api.getActiveProcesses();

    expect(fetch).toHaveBeenCalledWith("/api/processes", expect.anything());
  });

  it("getActiveProcesses appends runId as a query param when given", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));

    await api.getActiveProcesses("r1");

    expect(fetch).toHaveBeenCalledWith("/api/processes?runId=r1", expect.anything());
  });

  it("ingestIssues POSTs the issue id list", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, started: ["a"], skipped: [] }),
    );

    await api.ingestIssues(["a", "b"]);

    expect(fetch).toHaveBeenCalledWith(
      "/api/linear/ingest",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ issueIds: ["a", "b"] }),
      }),
    );
  });

  it("sendChatMessage POSTs the message and returns the reply", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ reply: "hi there", durationMs: 42 }),
    );

    const result = await api.sendChatMessage("r1", "hello");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/chat",
      expect.objectContaining({ body: JSON.stringify({ message: "hello" }) }),
    );
    expect(result).toEqual({ reply: "hi there", durationMs: 42 });
  });

  it("throws the server-provided error message on a non-ok response", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ error: "Run not found" }, false, 404),
    );

    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to an HTTP status error when the error body has no message", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({}, false, 500));

    await expect(api.getRun("r1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an HTTP status error when the error body isn't valid JSON", async () => {
    const res = {
      ok: false,
      status: 503,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response;
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(res);

    await expect(api.getRun("r1")).rejects.toThrow("HTTP 503");
  });

  it("getEvents requests the events endpoint for a run", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ events: [] }));

    await api.getEvents("r1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/r1/events", expect.anything());
  });

  it("getArtifacts requests the artifacts endpoint for a run", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ artifacts: [] }));

    await api.getArtifacts("r1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/r1/artifacts", expect.anything());
  });

  it("getRunSkills requests the skills endpoint for a run", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    );

    await api.getRunSkills("r1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/r1/skills", expect.anything());
  });

  it("reReviewPlan POSTs to the re-review-plan endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));

    await api.reReviewPlan("r1", "focus on tests");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/re-review-plan",
      expect.objectContaining({ body: JSON.stringify({ note: "focus on tests" }) }),
    );
  });

  it("revisePlan POSTs to the revise-plan endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "r1" }));

    await api.revisePlan("r1");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/revise-plan",
      expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
    );
  });

  it("approveReview POSTs with no body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));

    await api.approveReview("r1");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/approve-review",
      expect.objectContaining({ method: "POST", headers: {} }),
    );
  });

  it("pauseRun and resumeRun POST to their respective endpoints", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));

    await api.pauseRun("r1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/pause", expect.objectContaining({ method: "POST" }));

    await api.resumeRun("r1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/resume", expect.objectContaining({ method: "POST" }));
  });

  it("retryStage POSTs to the retry endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing", retrying: true }),
    );

    await api.retryStage("r1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/r1/actions/retry", expect.objectContaining({ method: "POST" }));
  });

  it("getProcessOutput requests the process output endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processId: "p1", output: "log output" }),
    );

    const result = await api.getProcessOutput("p1");

    expect(fetch).toHaveBeenCalledWith("/api/processes/p1/output", expect.anything());
    expect(result).toEqual({ processId: "p1", output: "log output" });
  });

  it("fetchPendingIssues requests the pending linear issues endpoint", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ issues: [] }));

    await api.fetchPendingIssues();

    expect(fetch).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
  });

  it("answerQuestions POSTs the answers array", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, run: {} }));

    await api.answerQuestions("r1", [{ questionId: "q1", answer: "yes" }]);

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/r1/actions/answer-questions",
      expect.objectContaining({
        body: JSON.stringify({ answers: [{ questionId: "q1", answer: "yes" }] }),
      }),
    );
  });
});
