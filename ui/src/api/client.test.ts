import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api } from "./client.ts";

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("api client", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GETs runs without a state filter", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));

    await api.getRuns();

    expect(fetch).toHaveBeenCalledWith("/api/runs", { headers: {} });
  });

  it("GETs runs with a state filter appended as a query param", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));

    await api.getRuns("Planning");

    expect(fetch).toHaveBeenCalledWith("/api/runs?state=Planning", { headers: {} });
  });

  it("returns the parsed JSON body on success", async () => {
    const runs = [{ id: "r1" }];
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs }));

    const result = await api.getRuns();

    expect(result).toEqual({ runs });
  });

  it("sets Content-Type and serializes the body for POST requests with a body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing" }),
    );

    await api.approvePlan("run-1", "looks good");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "looks good" }),
    });
  });

  it("omits the note field when not provided", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing" }),
    );

    await api.approvePlan("run-1");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/approve-plan",
      expect.objectContaining({ body: JSON.stringify({ note: undefined }) }),
    );
  });

  it("does not set Content-Type for POST requests without a body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));

    await api.pauseRun("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/pause", {
      method: "POST",
      headers: {},
    });
  });

  it("defaults rejectPlan's mode to 'iterate'", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );

    await api.rejectPlan("run-1", "needs more detail");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: "needs more detail", mode: "iterate" }),
      }),
    );
  });

  it("passes an explicit rejectPlan mode through instead of the default", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );

    await api.rejectPlan("run-1", "context", "fresh");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: "context", mode: "fresh" }),
      }),
    );
  });

  it("treats an empty-string rejectPlan context the same as omitted", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Planning" }),
    );

    await api.rejectPlan("run-1", "");

    expect(fetch).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/reject-plan",
      expect.objectContaining({
        body: JSON.stringify({ context: undefined, mode: "iterate" }),
      }),
    );
  });

  it("appends runId as a query param for getActiveProcesses when provided", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));

    await api.getActiveProcesses("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/processes?runId=run-1", { headers: {} });
  });

  it("omits the query param for getActiveProcesses when no runId is given", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));

    await api.getActiveProcesses();

    expect(fetch).toHaveBeenCalledWith("/api/processes", { headers: {} });
  });

  it("throws an Error with the server's error message on a failed request", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ error: "Run not found" }, false, 404),
    );

    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to an HTTP status message when the error body has no error field", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({}, false, 500));

    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an HTTP status message when the error body isn't valid JSON", async () => {
    const res = {
      ok: false,
      status: 503,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response;
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(res);

    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 503");
  });

  it("sends issueIds for ingestIssues", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, started: ["a"], skipped: [] }),
    );

    await api.ingestIssues(["a", "b"]);

    expect(fetch).toHaveBeenCalledWith("/api/linear/ingest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ issueIds: ["a", "b"] }),
    });
  });

  it("sends a chat message and returns the reply", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ reply: "hi there", durationMs: 42 }),
    );

    const result = await api.sendChatMessage("run-1", "hello");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(result).toEqual({ reply: "hi there", durationMs: 42 });
  });

  it("answers questions with the given payload", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, run: { id: "run-1" } }),
    );

    await api.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/answer-questions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers: [{ questionId: "q1", answer: "yes" }] }),
    });
  });

  it("fetches pending Linear issues", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ issues: [] }));

    await api.fetchPendingIssues();

    expect(fetch).toHaveBeenCalledWith("/api/linear/pending", { headers: {} });
  });

  it("fetches process output by id", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processId: "p1", output: "log lines" }),
    );

    const result = await api.getProcessOutput("p1");

    expect(fetch).toHaveBeenCalledWith("/api/processes/p1/output", { headers: {} });
    expect(result).toEqual({ processId: "p1", output: "log lines" });
  });

  it("GETs run skills for a run id", async () => {
    const data = { injectedSkills: [], distillationDecision: null, distilledSkill: null };
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(data));

    const result = await api.getRunSkills("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/skills", { headers: {} });
    expect(result).toEqual(data);
  });

  it("GETs artifacts for a run id", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ artifacts: [] }));

    await api.getArtifacts("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/artifacts", { headers: {} });
  });

  it("GETs events for a run id", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ events: [] }));

    await api.getEvents("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/events", { headers: {} });
  });

  it("re-reviews a plan with an optional note", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, runId: "run-1" }),
    );

    await api.reReviewPlan("run-1", "focus on tests");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/re-review-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "focus on tests" }),
    });
  });

  it("revises a plan with an optional note", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, runId: "run-1" }),
    );

    await api.revisePlan("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/revise-plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: undefined }),
    });
  });

  it("approves a review", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Done" }),
    );

    const result = await api.approveReview("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-review", {
      method: "POST",
      headers: {},
    });
    expect(result).toEqual({ ok: true, state: "Done" });
  });

  it("resumes a run", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));

    await api.resumeRun("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/resume", {
      method: "POST",
      headers: {},
    });
  });

  it("retries the current stage", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing", retrying: true }),
    );

    const result = await api.retryStage("run-1");

    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/retry", {
      method: "POST",
      headers: {},
    });
    expect(result.retrying).toBe(true);
  });
});
