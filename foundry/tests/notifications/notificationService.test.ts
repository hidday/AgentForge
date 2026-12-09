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
    summary: "The plan is ambiguous about the auth strategy.",
    linearIssue: { id: "LIN-1", identifier: "LIN-1", title: "Add auth", url: "https://linear.app/x" },
    runState: "AwaitingPlanApproval",
    runUrl: "http://localhost:5173/runs/run-1",
    ...overrides,
  };
}

describe("reasonLabel (via NotificationService.sendHumanRequest title)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each([
    ["plan_ambiguous", "Plan needs review (ambiguous)"],
    ["plan_low_confidence", "Plan needs review (low confidence)"],
    ["impl_rejected", "Implementation needs review (rejected by agent)"],
    ["impl_uncertain", "Implementation needs review (uncertain)"],
    ["other", "Human intervention requested"],
  ] as const)("renders the correct label for reason=%s", async (reason, expectedLabel) => {
    const service = new NotificationService(
      { emailFrom: "bot@acme.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(makePayload({ reason }));

    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.text).toContain(expectedLabel);
  });
});

describe("NotificationService.isConfigured", () => {
  it("is false when neither slack nor email are configured", () => {
    const service = new NotificationService(
      { emailFrom: "bot@acme.com" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(false);
  });

  it("is true when a slack webhook is configured", () => {
    const service = new NotificationService(
      { emailFrom: "bot@acme.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is true only when BOTH emailTo and resendApiKey are present", () => {
    const partial = new NotificationService(
      { emailFrom: "bot@acme.com", emailTo: "ops@acme.com" },
      makeLogger() as never,
    );
    expect(partial.isConfigured()).toBe(false);

    const full = new NotificationService(
      { emailFrom: "bot@acme.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(full.isConfigured()).toBe(true);
  });
});

describe("NotificationService.sendHumanRequest", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("attempts neither channel and returns all-false when nothing is configured", async () => {
    const service = new NotificationService({ emailFrom: "bot@acme.com" }, makeLogger() as never);

    const result = await service.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it("posts to the slack webhook and reports ok:true on success", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });
    const config: NotificationConfig = {
      emailFrom: "bot@acme.com",
      slackWebhookUrl: "https://hooks.slack.com/services/x",
    };
    const service = new NotificationService(config, makeLogger() as never);

    const result = await service.sendHumanRequest(
      makePayload({ planConfidence: 0.42, openQuestions: [
        { id: "q1", question: "Which DB?", requiredForExecution: true },
      ] }),
    );

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(global.fetch).toHaveBeenCalledWith(
      "https://hooks.slack.com/services/x",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.text).toContain("LIN-1");
  });

  it("records a slack failure (non-ok response) with the error message and logs a warning", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 500,
      text: () => Promise.resolve("Internal error"),
    });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "bot@acme.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("Slack webhook returned 500");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("sends an email via Resend and reports ok:true on success, splitting multiple recipients", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "bot@acme.com",
        emailTo: "a@acme.com, b@acme.com",
        resendApiKey: "resend-key",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(
      makePayload({ context: "Extra context for the email body." }),
    );

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(global.fetch).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer resend-key" }),
      }),
    );
    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.to).toEqual(["a@acme.com", "b@acme.com"]);
    expect(body.html).toContain("Add auth");
    expect(body.text).toContain("Add auth");
  });

  it("records an email failure and logs a warning without throwing", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 401,
      text: () => Promise.resolve("Unauthorized"),
    });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "bot@acme.com", emailTo: "a@acme.com", resendApiKey: "bad-key" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("Resend returned 401");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("attempts both channels concurrently when both are configured", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "bot@acme.com",
        slackWebhookUrl: "https://hooks.slack.com/x",
        emailTo: "a@acme.com",
        resendApiKey: "key",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(true);
    expect(result.email.ok).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("includes plan confidence and open questions in the rendered email text and html", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "bot@acme.com", emailTo: "a@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.81,
        openQuestions: [
          { id: "q1", question: "Which region?", requiredForExecution: true },
          { id: "q2", question: "Any SLAs?", requiredForExecution: false },
        ],
      }),
    );

    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.text).toContain("Plan confidence: 0.81");
    expect(body.text).toContain("Open questions:");
    expect(body.text).toContain("[required] Which region?");
    expect(body.text).toContain("- Any SLAs?");
    expect(body.html).toContain("[required]");
    expect(body.html).toContain("Which region?");
  });

  it("handles untitled issues and missing issue url gracefully in both slack and email paths", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "bot@acme.com",
        slackWebhookUrl: "https://hooks.slack.com/x",
        emailTo: "a@acme.com",
        resendApiKey: "key",
      },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        linearIssue: { id: "LIN-2", title: null, url: null },
        reason: "other",
      }),
    );

    const slackBody = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(slackBody.text).toContain("(untitled)");
    const emailBody = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[1][1].body);
    expect(emailBody.html).toContain("(untitled)");
  });
});
