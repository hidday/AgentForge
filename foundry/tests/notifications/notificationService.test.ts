import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NotificationService, type NotificationPayload } from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "Plan is unclear on the auth approach.",
    linearIssue: {
      id: "issue-1",
      identifier: "LIN-1",
      title: "Add login",
      url: "https://linear.app/team/issue/LIN-1",
    },
    runState: "AwaitingPlanApproval",
    runUrl: "http://localhost:5173/runs/run-1",
    ...overrides,
  };
}

describe("NotificationService.isConfigured", () => {
  it("returns false when neither slack nor email is configured", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(false);
  });

  it("returns true when slackWebhookUrl alone is set", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("returns true when both emailTo and resendApiKey are set", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("returns false when only emailTo is set without resendApiKey", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(false);
  });

  it("returns false when only resendApiKey is set without emailTo", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", resendApiKey: "key" },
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

  it("attempts neither channel and returns both unattempted when nothing is configured", async () => {
    const service = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);

    const result = await service.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a slack webhook and marks it ok on a successful response", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://hooks.slack.com/x",
      expect.objectContaining({ method: "POST" }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.text).toContain("LIN-1");
    expect(body.blocks).toBeInstanceOf(Array);
  });

  it("records a slack failure with the response status/body and logs a warning", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: () => Promise.resolve("internal error"),
    });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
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

  it("handles a slack response whose text() call itself rejects", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.reject(new Error("stream closed")),
    });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("503");
  });

  it("records a non-Error slack rejection by stringifying it", async () => {
    fetchMock.mockRejectedValue("network down");
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.error).toBe("network down");
  });

  it("includes planConfidence, context, and openQuestions fields in the slack message when present", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        context: "Here is some long context. ".repeat(100),
        openQuestions: [
          { id: "q1", question: "Which DB?", requiredForExecution: true },
          { id: "q2", question: "Naming convention?", requiredForExecution: false },
        ],
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const blocksText = JSON.stringify(body.blocks);
    expect(blocksText).toContain("0.42");
    expect(blocksText).toContain("Open questions");
    expect(blocksText).toContain("required");
    expect(blocksText).toContain("Which DB?");
  });

  it("truncates long context in the slack context block", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    const longContext = "x".repeat(2000);

    await service.sendHumanRequest(makePayload({ context: longContext }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const blocksText = JSON.stringify(body.blocks);
    expect(blocksText).toContain("…");
    expect(blocksText.length).toBeLessThan(longContext.length + 500);
  });

  it("omits the Open Linear issue button when linearIssue.url is absent", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: null, url: null } }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    const blocksText = JSON.stringify(body.blocks);
    expect(blocksText).not.toContain("Open Linear issue");
    expect(blocksText).toContain("untitled");
  });

  it("falls back to the raw issue id when identifier is absent in the slack title", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: "T", url: null } }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.text).toContain("issue-1");
  });

  it("sends an email via Resend and marks it ok on success", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "AgentForge <a@b.com>", emailTo: "ops@acme.com, dev@acme.com", resendApiKey: "key-123" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer key-123" }),
      }),
    );
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.to).toEqual(["ops@acme.com", "dev@acme.com"]);
    expect(body.html).toContain("Add login");
    expect(body.text).toContain("Add login");
  });

  it("records an email failure with the response status/body", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 429, text: () => Promise.resolve("rate limited") });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("429");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("records a non-Error email rejection by stringifying it", async () => {
    fetchMock.mockRejectedValue({ weird: "object" });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("[object Object]");
  });

  it("sends both slack and email concurrently when both are configured", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "a@b.com",
        emailTo: "ops@acme.com",
        resendApiKey: "key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(true);
    expect(result.email.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("includes planConfidence and open questions (capped at 5, with required marker) in the email body", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    const openQuestions = Array.from({ length: 6 }, (_, i) => ({
      id: `q${String(i)}`,
      question: `Question ${String(i)}?`,
      requiredForExecution: i === 0,
    }));

    await service.sendHumanRequest(
      makePayload({ planConfidence: 0.77, context: "Some context here", openQuestions }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.html).toContain("0.77");
    expect(body.html).toContain("[required]".replace("[", "").replace("]", "") || "required");
    expect(body.text).toContain("0.77");
    expect(body.text).toContain("Question 0?");
    // capped to 5 of 6 questions
    expect(body.text).not.toContain("Question 5?");
  });

  it("escapes HTML special characters in the email body", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        summary: "<script>alert('xss')</script> & \"quotes\"",
        linearIssue: { id: "issue-1", title: "<b>Bold</b> & stuff", url: null },
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.html).not.toContain("<script>");
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).toContain("&amp;");
  });

  it("renders the correct reasonLabel for every HumanRequestReason", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const expectations: [NotificationPayload["reason"], string][] = [
      ["plan_ambiguous", "Plan needs review (ambiguous)"],
      ["plan_low_confidence", "Plan needs review (low confidence)"],
      ["impl_rejected", "Implementation needs review (rejected by agent)"],
      ["impl_uncertain", "Implementation needs review (uncertain)"],
      ["other", "Human intervention requested"],
    ];

    for (const [reason, label] of expectations) {
      fetchMock.mockClear();
      await service.sendHumanRequest(makePayload({ reason }));
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
      expect(body.text).toContain(label);
    }
  });

  it("falls back to '(untitled)' in the email subject/html/text when linearIssue.title is null", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: null, url: null } }),
    );

    const [url, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string);
    expect(url).toBe("https://api.resend.com/emails");
    expect(body.subject).toContain("(untitled)");
    expect(body.html).toContain("(untitled)");
    expect(body.text).toContain("(untitled)");
  });

  it("includes the Linear link in the email html when url is present", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "ops@acme.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(makePayload());

    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.html).toContain("Open Linear issue");
    expect(body.text).toContain("Linear:");
  });
});
