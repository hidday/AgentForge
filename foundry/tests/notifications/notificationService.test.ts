import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NotificationService, type NotificationPayload } from "../../src/notifications/notificationService.js";

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "Needs a human look",
    linearIssue: { id: "LIN-1", identifier: "LIN-1", title: "Add login", url: "https://linear.app/LIN-1" },
    runState: "AwaitingPlanApproval",
    runUrl: "http://localhost:5173/runs/run-1",
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("NotificationService.isConfigured", () => {
  it("is false when neither slack nor email is configured", () => {
    const service = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);
    expect(service.isConfigured()).toBe(false);
  });

  it("is true when a slack webhook is set", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are set", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is false when only emailTo is set without an API key", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(false);
  });
});

describe("NotificationService.sendHumanRequest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("attempts no channels and returns all-false when nothing is configured", async () => {
    const service = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);
    const result = await service.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a Slack message and marks it ok on success", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(
      makePayload({ planConfidence: 0.42, openQuestions: [
        { id: "q1", question: "Which auth provider?", requiredForExecution: true },
      ] }),
    );

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/x",
      expect.objectContaining({ method: "POST" }),
    );
    const [, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(options.body as string);
    expect(body.text).toContain("LIN-1");
    expect(body.text).toContain("Plan needs review (ambiguous)");
    expect(JSON.stringify(body.blocks)).toContain("0.42");
    expect(JSON.stringify(body.blocks)).toContain("Which auth provider?");
    expect(JSON.stringify(body.blocks)).toContain("Open Linear issue");
  });

  it("marks Slack as failed and logs a warning when the webhook returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, text: async () => "unavailable" });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.attempted).toBe(true);
    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("503");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("marks Slack as failed when fetch itself rejects (network error)", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("network down");
  });

  it("sends an email via Resend and marks it ok on success, splitting comma-separated recipients", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "bot@agentforge.dev", emailTo: "a@b.com, c@d.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(
      makePayload({ context: "Extra context here", openQuestions: [
        { id: "q1", question: "Which DB?", requiredForExecution: false },
      ] }),
    );

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer re_key" }),
      }),
    );
    const [, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(options.body as string);
    expect(body.from).toBe("bot@agentforge.dev");
    expect(body.to).toEqual(["a@b.com", "c@d.com"]);
    expect(body.subject).toContain("LIN-1");
    expect(body.html).toContain("Which DB?");
    expect(body.html).toContain("Extra context here");
    expect(body.text).toContain("Which DB?");
    expect(body.text).toContain(payloadRunUrl());

    function payloadRunUrl() {
      return "http://localhost:5173/runs/run-1";
    }
  });

  it("escapes HTML-significant characters from issue titles and summaries in the email body", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "bot@agentforge.dev", emailTo: "a@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        summary: "<script>alert(1)</script>",
        linearIssue: { id: "LIN-1", title: "<b>bold</b> & risky", url: null },
      }),
    );

    const [, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(options.body as string);
    expect(body.html).not.toContain("<script>");
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).toContain("&lt;b&gt;bold&lt;/b&gt; &amp; risky");
  });

  it("marks email as failed and logs a warning when Resend returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422, text: async () => "bad request" });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "bot@agentforge.dev", emailTo: "a@b.com", resendApiKey: "re_key" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("422");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("attempts both channels concurrently when both are configured", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "bot@agentforge.dev",
        emailTo: "a@b.com",
        resendApiKey: "re_key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["plan_ambiguous", "Plan needs review (ambiguous)"],
    ["plan_low_confidence", "Plan needs review (low confidence)"],
    ["impl_rejected", "Implementation needs review (rejected by agent)"],
    ["impl_uncertain", "Implementation needs review (uncertain)"],
    ["other", "Human intervention requested"],
  ] as const)("maps reason %s to the label %s in the slack title", async (reason, label) => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(makePayload({ reason }));

    const [, options] = fetchMock.mock.calls[0];
    const body = JSON.parse(options.body as string);
    expect(body.text).toContain(label);
  });
});
