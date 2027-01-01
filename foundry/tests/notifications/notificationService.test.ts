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
    summary: "The plan has open questions that need human input.",
    linearIssue: { id: "LIN-1", identifier: "ENG-42", title: "Fix the bug", url: "https://linear.app/issue/ENG-42" },
    runState: "HumanClarificationNeeded",
    runUrl: "https://dashboard.example.com/runs/run-1",
    ...overrides,
  };
}

function okResponse(): Response {
  return { ok: true, status: 200, text: async () => "" } as Response;
}

function failResponse(status: number, body = "bad request"): Response {
  return { ok: false, status, text: async () => body } as Response;
}

describe("NotificationService.isConfigured", () => {
  it("is false when neither Slack nor email is configured", () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);
    expect(svc.isConfigured()).toBe(false);
  });

  it("is true when a Slack webhook URL is configured", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are configured", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "x@y.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is false when emailTo is set without resendApiKey", () => {
    const svc = new NotificationService({ emailFrom: "a@b.com", emailTo: "x@y.com" }, makeLogger() as never);
    expect(svc.isConfigured()).toBe(false);
  });
});

describe("NotificationService.sendHumanRequest", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue(okResponse());
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function config(overrides: Partial<NotificationConfig> = {}): NotificationConfig {
    return { emailFrom: "AgentForge <bot@example.com>", ...overrides };
  }

  it("does not attempt any channel when none are configured", async () => {
    const svc = new NotificationService(config(), makeLogger() as never);

    const result = await svc.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a Slack webhook request and marks it ok on success", async () => {
    const svc = new NotificationService(
      config({ slackWebhookUrl: "https://hooks.slack.com/services/x" }),
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/x",
      expect.objectContaining({ method: "POST" }),
    );
    const [, options] = fetchMock.mock.calls[0]!;
    const body = JSON.parse((options as { body: string }).body);
    expect(body.text).toContain("ENG-42");
    expect(body.blocks[0].text.text).toContain("Plan needs review (ambiguous)");
  });

  it("includes plan confidence and open questions in the Slack payload when present", async () => {
    const svc = new NotificationService(
      config({ slackWebhookUrl: "https://hooks.slack.com/services/x" }),
      makeLogger() as never,
    );
    const payload = makePayload({
      planConfidence: 0.42,
      context: "Some extra context for the reviewer.",
      openQuestions: [
        { id: "q1", question: "Should we use OAuth2?", requiredForExecution: true },
        { id: "q2", question: "Which region?", requiredForExecution: false },
      ],
    });

    await svc.sendHumanRequest(payload);

    const [, options] = fetchMock.mock.calls[0]!;
    const body = JSON.parse((options as { body: string }).body);
    const allText = JSON.stringify(body);
    expect(allText).toContain("0.42");
    expect(allText).toContain("Should we use OAuth2?");
    expect(allText).toContain("Some extra context");
  });

  it("marks Slack as failed (without throwing) when the webhook returns a non-ok response", async () => {
    fetchMock.mockResolvedValue(failResponse(500, "server error"));
    const logger = makeLogger();
    const svc = new NotificationService(
      config({ slackWebhookUrl: "https://hooks.slack.com/services/x" }),
      logger as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("sends an email via Resend and marks it ok on success", async () => {
    const svc = new NotificationService(
      config({ emailTo: "a@x.com, b@y.com", resendApiKey: "key-123" }),
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer key-123" }),
      }),
    );
    const [, options] = fetchMock.mock.calls[0]!;
    const body = JSON.parse((options as { body: string }).body);
    expect(body.to).toEqual(["a@x.com", "b@y.com"]);
    expect(body.subject).toContain("ENG-42");
    expect(body.html).toContain("Fix the bug");
    expect(body.text).toContain("Fix the bug");
  });

  it("marks email as failed (without throwing) when Resend returns a non-ok response", async () => {
    fetchMock.mockResolvedValue(failResponse(401, "unauthorized"));
    const logger = makeLogger();
    const svc = new NotificationService(
      config({ emailTo: "a@x.com", resendApiKey: "key-123" }),
      logger as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("401");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("attempts both Slack and email concurrently when both are configured", async () => {
    const svc = new NotificationService(
      config({
        slackWebhookUrl: "https://hooks.slack.com/services/x",
        emailTo: "a@x.com",
        resendApiKey: "key-123",
      }),
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("renders a fallback '(untitled)' label when the issue has no title", async () => {
    const svc = new NotificationService(
      config({ slackWebhookUrl: "https://hooks.slack.com/services/x" }),
      makeLogger() as never,
    );
    const payload = makePayload({ linearIssue: { id: "LIN-2", title: null, url: null } });

    await svc.sendHumanRequest(payload);

    const [, options] = fetchMock.mock.calls[0]!;
    const body = JSON.parse((options as { body: string }).body);
    expect(body.text).toContain("(untitled)");
    // No Linear issue URL means no "Open Linear issue" button.
    const actionBlock = body.blocks.find((b: { type: string }) => b.type === "actions");
    expect(actionBlock.elements).toHaveLength(1);
  });
});
