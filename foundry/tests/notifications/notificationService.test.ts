import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationConfig,
  type NotificationPayload,
} from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "Summary text",
    linearIssue: { id: "issue-1", identifier: "LIN-1", title: "Add feature", url: "https://linear.app/x" },
    runState: "AwaitingPlanApproval",
    runUrl: "http://localhost:5173/runs/run-1",
    ...overrides,
  };
}

describe("NotificationService.isConfigured", () => {
  function makeConfig(overrides: Partial<NotificationConfig> = {}): NotificationConfig {
    return { emailFrom: "bot@example.com", ...overrides };
  }

  it("is false when neither slack nor email is configured", () => {
    const service = new NotificationService(makeConfig(), makeLogger() as never);
    expect(service.isConfigured()).toBe(false);
  });

  it("is true when a slack webhook url is set", () => {
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are set", () => {
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "key" }),
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is false when emailTo is set without a resend api key", () => {
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com" }),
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

  it("returns both attempted=false when nothing is configured and makes no requests", async () => {
    const service = new NotificationService({ emailFrom: "bot@example.com" }, makeLogger() as never);

    const result = await service.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a slack message and reports ok=true on a 2xx response", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(
      makePayload({ planConfidence: 0.5, context: "extra context", openQuestions: [
        { id: "q1", question: "What auth method?", requiredForExecution: true },
      ] }),
    );

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/x",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { text: string };
    expect(body.text).toContain("LIN-1");
  });

  it("records a slack error without throwing when the webhook returns non-2xx", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve("oops") });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("sends an email via Resend and reports ok=true, splitting multiple recipients", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com, b@example.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer key" }),
      }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { to: string[] };
    expect(body.to).toEqual(["a@example.com", "b@example.com"]);
  });

  it("records an email error without throwing when Resend returns non-2xx", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422, text: () => Promise.resolve("bad request") });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("422");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("attempts both slack and email when both are configured", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "bot@example.com",
        slackWebhookUrl: "https://hooks.slack.com/x",
        emailTo: "a@example.com",
        resendApiKey: "key",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.attempted).toBe(true);
    expect(result.email.attempted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("renders email html/text with an untitled issue, no url, and no confidence/questions", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        linearIssue: { id: "issue-1", title: null, url: null },
        planConfidence: undefined,
        openQuestions: undefined,
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as {
      html: string;
      text: string;
    };
    expect(body.html).toContain("(untitled)");
    expect(body.text).toContain("(untitled)");
    expect(body.text).not.toContain("Linear:");
  });
});
