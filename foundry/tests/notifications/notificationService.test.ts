import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationConfig,
  type NotificationPayload,
} from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan has an ambiguous step.",
    runState: "HumanClarificationNeeded",
    runUrl: "https://app.example.com/runs/run-1",
    linearIssue: { id: "LIN-1", identifier: "ENG-1", title: "Fix thing", url: "https://linear.app/x" },
    ...overrides,
  };
}

function okResponse(): Response {
  return { ok: true, status: 200, text: () => Promise.resolve("") } as Response;
}
function failResponse(status: number, body: string): Response {
  return { ok: false, status, text: () => Promise.resolve(body) } as Response;
}

describe("NotificationService.isConfigured", () => {
  it("is false with no channels configured", () => {
    const service = new NotificationService({ emailFrom: "a@x.com" }, makeLogger() as never);
    expect(service.isConfigured()).toBe(false);
  });

  it("is true when a Slack webhook is set", () => {
    const service = new NotificationService(
      { emailFrom: "a@x.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is true only when both emailTo and resendApiKey are set", () => {
    const partial = new NotificationService(
      { emailFrom: "a@x.com", emailTo: "to@x.com" },
      makeLogger() as never,
    );
    expect(partial.isConfigured()).toBe(false);

    const full = new NotificationService(
      { emailFrom: "a@x.com", emailTo: "to@x.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(full.isConfigured()).toBe(true);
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

  it("attempts nothing when no channel is configured", async () => {
    const service = new NotificationService({ emailFrom: "a@x.com" }, makeLogger() as never);
    const result = await service.sendHumanRequest(makePayload());
    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a Slack message with confidence and open-question fields when present", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "a@x.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        openQuestions: [
          { id: "q1", question: "What about edge case X?", requiredForExecution: true },
          { id: "q2", question: "Minor nit", requiredForExecution: false },
        ],
      }),
    );

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: false, ok: false });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/x",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { text: string };
    expect(body.text).toContain("Plan needs review (ambiguous)");
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("records a Slack failure when the webhook responds with a non-ok status", async () => {
    fetchMock.mockResolvedValue(failResponse(500, "server exploded"));
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "a@x.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("sends an email via Resend to all comma-separated recipients and marks it ok", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      { emailFrom: "from@x.com", emailTo: "a@x.com, b@x.com", resendApiKey: "secret-key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(
      makePayload({ context: "some extra context", reason: "impl_rejected" }),
    );

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer secret-key" }),
      }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(body.to).toEqual(["a@x.com", "b@x.com"]);
    expect(body.subject).toContain("Implementation needs review (rejected by agent)");
    expect(body.html).toContain("some extra context");
    expect(body.text).toContain("some extra context");
  });

  it("records an email failure with the Resend error status", async () => {
    fetchMock.mockResolvedValue(failResponse(422, "invalid recipient"));
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "from@x.com", emailTo: "bad@x.com", resendApiKey: "secret-key" },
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

  it("sends Slack and email concurrently when both are configured", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      {
        emailFrom: "from@x.com",
        emailTo: "a@x.com",
        resendApiKey: "key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.attempted).toBe(true);
    expect(result.email.attempted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("escapes HTML special characters and truncates long context in the email body", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      { emailFrom: "from@x.com", emailTo: "a@x.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    const longContext = "x".repeat(2100);
    await service.sendHumanRequest(
      makePayload({
        reason: "other",
        linearIssue: { id: "LIN-2", title: '<script>alert("hi")</script>', url: null },
        context: longContext,
        openQuestions: [{ id: "q1", question: "Q?", requiredForExecution: true }],
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { html: string };
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).not.toContain("<script>alert");
    expect(body.html).toContain("…");
    // The raw 2100-char context must be truncated to 2000 chars (plus ellipsis)
    // before being embedded, not passed through in full.
    expect(body.html).not.toContain(longContext);
    expect(body.html).toContain("x".repeat(1999));
    expect(body.html).not.toContain("x".repeat(2000));
  });
});
