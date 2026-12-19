import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationPayload,
  type NotificationConfig,
} from "../../src/notifications/notificationService.js";

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_low_confidence",
    summary: "Plan confidence is below threshold.",
    linearIssue: {
      id: "LIN-1",
      identifier: "ENG-42",
      title: "Add validation middleware",
      url: "https://linear.app/team/issue/ENG-42",
    },
    runState: "AwaitingHumanInput",
    runUrl: "https://foundry.example.com/runs/run-1",
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("NotificationService.isConfigured()", () => {
  it("returns false when neither Slack nor email is configured", () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);
    expect(svc.isConfigured()).toBe(false);
  });

  it("returns true when a Slack webhook URL is configured", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/services/x" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("returns true when emailTo and resendApiKey are both configured", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com", resendApiKey: "re_123" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("returns false when only emailTo is configured without a resend API key", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(false);
  });
});

describe("NotificationService.sendHumanRequest()", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("attempts neither channel when nothing is configured", async () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: false, ok: false });
    expect(result.email).toEqual({ attempted: false, ok: false });
  });

  it("posts to the Slack webhook and reports ok:true on a 2xx response", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const config: NotificationConfig = {
      emailFrom: "a@b.com",
      slackWebhookUrl: "https://hooks.slack.com/services/x",
    };
    const svc = new NotificationService(config, makeLogger() as never);
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email.attempted).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/x",
      expect.objectContaining({ method: "POST" }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
    expect(body.text).toContain("Plan needs review (low confidence)");
    expect(body.text).toContain("ENG-42");
  });

  it("records a slack error and logs a warning on a non-2xx response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 500, text: async () => "internal error" });
    global.fetch = fetchMock as unknown as typeof fetch;
    const logger = makeLogger();

    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/services/x" },
      logger as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.attempted).toBe(true);
    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(result.slack.error).toContain("internal error");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("records a slack error when fetch itself rejects", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/services/x" },
      makeLogger() as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("network down");
  });

  it("stringifies a non-Error slack rejection", async () => {
    // eslint-disable-next-line prefer-promise-reject-errors
    const fetchMock = vi.fn().mockRejectedValue("boom");
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/services/x" },
      makeLogger() as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("boom");
  });

  it("stringifies a non-Error email rejection", async () => {
    // eslint-disable-next-line prefer-promise-reject-errors
    const fetchMock = vi.fn().mockRejectedValue("email boom");
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com", resendApiKey: "re_123" },
      makeLogger() as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("email boom");
  });

  it("sends an email via Resend and reports ok:true on success", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      { emailFrom: "AgentForge <a@b.com>", emailTo: "ops@b.com, lead@b.com", resendApiKey: "re_123" },
      makeLogger() as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer re_123" }),
      }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
    expect(body.to).toEqual(["ops@b.com", "lead@b.com"]);
    expect(body.from).toBe("AgentForge <a@b.com>");
    expect(body.subject).toContain("ENG-42");
    expect(body.html).toContain("<!doctype html>");
    expect(body.text).toContain("Plan needs review (low confidence)");
  });

  it("records an email error and logs a warning on a non-2xx Resend response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 422, text: async () => "bad request" });
    global.fetch = fetchMock as unknown as typeof fetch;
    const logger = makeLogger();

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com", resendApiKey: "re_123" },
      logger as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("422");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("sends both Slack and email concurrently when both are configured", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      {
        emailFrom: "a@b.com",
        emailTo: "ops@b.com",
        resendApiKey: "re_123",
        slackWebhookUrl: "https://hooks.slack.com/services/x",
      },
      makeLogger() as never,
    );
    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("includes plan confidence, open questions and a Linear issue link when present", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      {
        emailFrom: "a@b.com",
        emailTo: "ops@b.com",
        resendApiKey: "re_123",
        slackWebhookUrl: "https://hooks.slack.com/services/x",
      },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        context: "x".repeat(3000),
        openQuestions: [
          { id: "q1", question: "Should we strip unknown fields?", requiredForExecution: true },
          { id: "q2", question: "Optional naming convention?", requiredForExecution: false },
        ],
      }),
    );

    const slackBody = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
    const slackText = JSON.stringify(slackBody);
    expect(slackText).toContain("0.42");
    expect(slackText).toContain("[required]");
    expect(slackText).toContain("Should we strip unknown fields?");
    expect(slackText).toContain("…");

    const emailBody = JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body);
    expect(emailBody.html).toContain("Plan confidence");
    expect(emailBody.html).toContain("[required]");
    expect(emailBody.html).toContain("…");
    expect(emailBody.text).toContain("Plan confidence: 0.42");
    expect(emailBody.text).toContain("[required]");
  });

  it("omits plan confidence, context and open-questions blocks when absent", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      {
        emailFrom: "a@b.com",
        emailTo: "ops@b.com",
        resendApiKey: "re_123",
        slackWebhookUrl: "https://hooks.slack.com/services/x",
      },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(
      makePayload({
        summary: "Needs a human look.",
        linearIssue: { id: "LIN-1", title: null, url: null },
      }),
    );

    const emailBody = JSON.parse((fetchMock.mock.calls[1][1] as { body: string }).body);
    expect(emailBody.html).not.toContain("<strong>Plan confidence:</strong>");
    expect(emailBody.text).not.toContain("Plan confidence:");
    expect(emailBody.html).not.toContain("Context:");
    expect(emailBody.html).toContain("(untitled)");
    expect(emailBody.subject).toContain("(untitled)");
  });

  it("escapes HTML-significant characters in the email body", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@b.com", resendApiKey: "re_123" },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(
      makePayload({ summary: '<script>alert("x")</script> & "quoted"' }),
    );

    const emailBody = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
    expect(emailBody.html).not.toContain("<script>");
    expect(emailBody.html).toContain("&lt;script&gt;");
    expect(emailBody.html).toContain("&amp;");
    expect(emailBody.html).toContain("&quot;quoted&quot;");
  });

  it("covers every human-request reason label", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, text: async () => "" });
    global.fetch = fetchMock as unknown as typeof fetch;

    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/services/x" },
      makeLogger() as never,
    );

    const reasons: NotificationPayload["reason"][] = [
      "plan_ambiguous",
      "plan_low_confidence",
      "impl_rejected",
      "impl_uncertain",
      "other",
    ];

    for (const reason of reasons) {
      fetchMock.mockClear();
      await svc.sendHumanRequest(makePayload({ reason }));
      const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
      expect(typeof body.text).toBe("string");
      expect(body.text.length).toBeGreaterThan(0);
    }
  });
});
