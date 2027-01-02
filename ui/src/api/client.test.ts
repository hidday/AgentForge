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
    vi.restoreAllMocks();
  });

  it("GETs a run list with no query string when no filter is given", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ runs: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.getRuns();

    expect(fetchMock).toHaveBeenCalledWith("/api/runs", expect.objectContaining({ headers: {} }));
  });

  it("appends the state filter as a query param when provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ runs: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.getRuns("Planning");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs?state=Planning",
      expect.anything(),
    );
  });

  it("resolves with the parsed JSON body on a successful response", async () => {
    const payload = { run: { id: "run-1" }, artifacts: [], events: [] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(payload)));

    const result = await api.getRun("run-1");
    expect(result).toEqual(payload);
  });

  it("sets a JSON content-type header and serializes the body on a POST with a body", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
    vi.stubGlobal("fetch", fetchMock);

    await api.approvePlan("run-1", "go ahead");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/approve-plan",
      expect.objectContaining({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: "go ahead" }),
      }),
    );
  });

  it("omits the note field (sends undefined) when no note is passed to approvePlan", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, state: "Implementing" }));
    vi.stubGlobal("fetch", fetchMock);

    await api.approvePlan("run-1");

    const call = fetchMock.mock.calls[0];
    expect(JSON.parse(call[1].body as string)).toEqual({});
  });

  it("defaults rejectPlan's mode to 'iterate' when not specified", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, state: "PlanRevision" }));
    vi.stubGlobal("fetch", fetchMock);

    await api.rejectPlan("run-1");

    const call = fetchMock.mock.calls[0];
    expect(JSON.parse(call[1].body as string)).toEqual({ mode: "iterate" });
  });

  it("sends a bodyless POST for actions with no payload, such as approveReview", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, state: "Done" }));
    vi.stubGlobal("fetch", fetchMock);

    await api.approveReview("run-1");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/approve-review",
      expect.objectContaining({ method: "POST", headers: {} }),
    );
  });

  it("throws the server-provided error message when the response is not ok", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse({ error: "Run not found" }, false, 404)),
    );

    await expect(api.getRun("missing")).rejects.toThrow("Run not found");
  });

  it("falls back to a generic HTTP status message when the error body has no error field", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 500)));

    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 500");
  });

  it("falls back to the generic status message when the error body isn't valid JSON", async () => {
    const res = {
      ok: false,
      status: 503,
      json: () => Promise.reject(new Error("not json")),
    } as unknown as Response;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));

    await expect(api.getRun("run-1")).rejects.toThrow("HTTP 503");
  });

  it("requests process output by id", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ processId: "p1", output: "log text" }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.getProcessOutput("p1");
    expect(fetchMock).toHaveBeenCalledWith("/api/processes/p1/output", expect.anything());
    expect(result).toEqual({ processId: "p1", output: "log text" });
  });

  it("includes the runId query param for getActiveProcesses only when provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ processes: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.getActiveProcesses();
    expect(fetchMock).toHaveBeenCalledWith("/api/processes", expect.anything());

    await api.getActiveProcesses("run-1");
    expect(fetchMock).toHaveBeenCalledWith("/api/processes?runId=run-1", expect.anything());
  });

  it("posts the issue ids array for ingestIssues", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ ok: true, started: ["a"], skipped: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.ingestIssues(["a", "b"]);

    const call = fetchMock.mock.calls[0];
    expect(call[0]).toBe("/api/linear/ingest");
    expect(JSON.parse(call[1].body as string)).toEqual({ issueIds: ["a", "b"] });
  });

  it("posts answers for answerQuestions", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, run: {} }));
    vi.stubGlobal("fetch", fetchMock);

    const answers = [{ questionId: "q1", answer: "yes" }];
    await api.answerQuestions("run-1", answers);

    const call = fetchMock.mock.calls[0];
    expect(call[0]).toBe("/api/runs/run-1/actions/answer-questions");
    expect(JSON.parse(call[1].body as string)).toEqual({ answers });
  });

  it("posts the chat message and returns the reply payload for sendChatMessage", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ reply: "Hi there", durationMs: 42 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await api.sendChatMessage("run-1", "hello?");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/chat",
      expect.objectContaining({ body: JSON.stringify({ message: "hello?" }) }),
    );
    expect(result).toEqual({ reply: "Hi there", durationMs: 42 });
  });

  it("fetches pending Linear issues", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ issues: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.fetchPendingIssues();
    expect(fetchMock).toHaveBeenCalledWith("/api/linear/pending", expect.anything());
  });

  it("fetches a run's artifacts and events", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ artifacts: [] }))
      .mockResolvedValueOnce(jsonResponse({ events: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await api.getArtifacts("run-1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/artifacts", expect.anything());

    await api.getEvents("run-1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/events", expect.anything());
  });

  it("fetches run skills", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ injectedSkills: [], distillationDecision: null, distilledSkill: null }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.getRunSkills("run-1");
    expect(fetchMock).toHaveBeenCalledWith("/api/runs/run-1/skills", expect.anything());
  });

  it("posts re-review and revise-plan actions with the optional note", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, runId: "run-1" }));
    vi.stubGlobal("fetch", fetchMock);

    await api.reReviewPlan("run-1", "check auth");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/re-review-plan",
      expect.objectContaining({ body: JSON.stringify({ note: "check auth" }) }),
    );

    await api.revisePlan("run-1");
    const call = fetchMock.mock.calls[1];
    expect(call[0]).toBe("/api/runs/run-1/actions/revise-plan");
    expect(JSON.parse(call[1].body as string)).toEqual({});
  });

  it("posts pause, resume and retry actions for a run", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await api.pauseRun("run-1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/pause",
      expect.objectContaining({ method: "POST" }),
    );

    await api.resumeRun("run-1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/resume",
      expect.objectContaining({ method: "POST" }),
    );

    await api.retryStage("run-1");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/runs/run-1/actions/retry",
      expect.objectContaining({ method: "POST" }),
    );
  });
});
