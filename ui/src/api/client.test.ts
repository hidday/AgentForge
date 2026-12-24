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

  it("GETs a run list without a query string when no state filter is given", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));
    await api.getRuns();
    expect(fetch).toHaveBeenCalledWith("/api/runs", { headers: {} });
  });

  it("GETs a run list with a state query string when a filter is given", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ runs: [] }));
    await api.getRuns("Done");
    expect(fetch).toHaveBeenCalledWith("/api/runs?state=Done", { headers: {} });
  });

  it("sends a JSON content-type header and a serialized body for a POST with a body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing" }),
    );
    await api.approvePlan("run-1", "my note");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-plan", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify({ note: "my note" }),
    });
  });

  it("omits the note field (sends undefined) when no note is passed", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "Implementing" }),
    );
    await api.approvePlan("run-1");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({});
  });

  it("defaults the reject-plan mode to 'iterate'", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "x" }));
    await api.rejectPlan("run-1");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ mode: "iterate" });
  });

  it("sends a plain POST with no content-type header when there is no body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));
    await api.pauseRun("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/pause", {
      headers: {},
      method: "POST",
    });
  });

  it("throws the server-provided error message when the response is not ok", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ error: "Run not found" }, false, 404),
    );
    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to an HTTP-status error when the error body can't be parsed as JSON", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response);
    await expect(api.getRun("broken")).rejects.toThrow("HTTP 500");
  });

  it("falls back to an HTTP-status error when the error body has no 'error' field", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({}, false, 503));
    await expect(api.getRun("broken")).rejects.toThrow("HTTP 503");
  });

  it("builds the active-processes URL with and without a runId filter", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ processes: [] }));
    await api.getActiveProcesses();
    expect(fetch).toHaveBeenCalledWith("/api/processes", { headers: {} });

    await api.getActiveProcesses("run-9");
    expect(fetch).toHaveBeenCalledWith("/api/processes?runId=run-9", { headers: {} });
  });

  it("round-trips the resolved JSON body back to the caller", async () => {
    const payload = { reply: "hi there", durationMs: 42 };
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse(payload));
    const result = await api.sendChatMessage("run-1", "hello");
    expect(result).toEqual(payload);
  });

  it("sends the answers array as the request body for answerQuestions", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, run: {} }));
    const answers = [{ questionId: "q1", answer: "yes" }];
    await api.answerQuestions("run-1", answers);
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({ answers });
  });

  it("posts the selected issue ids for ingestIssues", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, started: ["a"], skipped: [] }),
    );
    await api.ingestIssues(["a", "b"]);
    expect(fetch).toHaveBeenCalledWith("/api/linear/ingest", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify({ issueIds: ["a", "b"] }),
    });
  });

  it("resumeRun and retryStage POST to their action endpoints with no body", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true }));
    await api.resumeRun("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/resume", {
      headers: {},
      method: "POST",
    });

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ ok: true, state: "x", retrying: true }),
    );
    await api.retryStage("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/retry", {
      headers: {},
      method: "POST",
    });
  });

  it("fetches process output and pending Linear issues via plain GETs", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ processId: "p1", output: "log output" }),
    );
    await api.getProcessOutput("p1");
    expect(fetch).toHaveBeenCalledWith("/api/processes/p1/output", { headers: {} });

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ issues: [] }));
    await api.fetchPendingIssues();
    expect(fetch).toHaveBeenCalledWith("/api/linear/pending", { headers: {} });
  });

  it("fetches run skills, artifacts, and events via plain GETs", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(
      jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    );
    await api.getRunSkills("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/skills", { headers: {} });

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ artifacts: [] }));
    await api.getArtifacts("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/artifacts", { headers: {} });

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ events: [] }));
    await api.getEvents("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/events", { headers: {} });
  });

  it("re-reviews and revises plans, and approves a review, via their action endpoints", async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
    await api.reReviewPlan("run-1", "look closer");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/re-review-plan", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify({ note: "look closer" }),
    });

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
    await api.reReviewPlan("run-1");
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1)!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toEqual({});

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
    await api.revisePlan("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/revise-plan", {
      headers: { "Content-Type": "application/json" },
      method: "POST",
      body: JSON.stringify({}),
    });

    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));
    await api.approveReview("run-1");
    expect(fetch).toHaveBeenCalledWith("/api/runs/run-1/actions/approve-review", {
      headers: {},
      method: "POST",
    });
  });
});
