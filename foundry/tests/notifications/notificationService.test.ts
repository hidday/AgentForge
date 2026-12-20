import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NotificationService, type NotificationPayload } from "../../src/notifications/notificationService.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function buildPayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan needs clarification",
    linearIssue: { id: "lin-1", identifier: "ENG-1", title: "Fix the thing", url: "https://linear.app/x" },
    runState: "HumanClarificationNeeded",
    runUrl: "https://foundry.local/runs/run-1",
    ...overrides,
  };
}

describe("NotificationService.isConfigured", () => {
  it("is false when nothing is configured", () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeMockLogger() as never);
    expect(svc.isConfigured()).toBe(false);
  });

  it("is true when a Slack webhook is configured", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeMockLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are configured", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@b.com", resendApiKey: "key" },
      makeMockLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is false when only emailTo is set without an API key", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@b.com" },
      makeMockLogger() as never,
    );
    expect(svc.isConfigured()).toBe(false);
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

  it("attempts neither channel when nothing is configured", async () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeMockLogger() as never);
    const result = await svc.sendHumanRequest(buildPayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a Slack webhook with the expected title and blocks, and reports ok", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeMockLogger() as never,
    );
    const payload = buildPayload({
      planConfidence: 0.42,
      context: "some context",
      openQuestions: [
        { id: "q1", question: "Is this safe?", requiredForExecution: true },
        { id: "q2", question: "What about edge cases?", requiredForExecution: false },
      ],
    });

    const result = await svc.sendHumanRequest(payload);

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://hooks.slack.com/x");
    const body = JSON.parse(init.body);
    expect(body.text).toContain("ENG-1");
    expect(body.text).toContain("Plan needs review (ambiguous)");
    const sectionWithFields = body.blocks.find((b: { fields?: unknown }) => b.fields);
    expect(JSON.stringify(sectionWithFields)).toContain("Plan confidence");
    expect(JSON.stringify(sectionWithFields)).toContain("0.42");
    expect(JSON.stringify(body.blocks)).toContain("required");
    expect(JSON.stringify(body.blocks)).toContain("Open Linear issue");
  });

  it("omits the Linear issue button and open-questions/context blocks when absent", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeMockLogger() as never,
    );
    const payload = buildPayload({
      linearIssue: { id: "lin-1", title: null, url: null },
    });

    await svc.sendHumanRequest(payload);

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(body.text).toContain("(untitled)");
    expect(JSON.stringify(body.blocks)).not.toContain("Open Linear issue");
    const actionsBlock = body.blocks.find((b: { type: string }) => b.type === "actions");
    expect(actionsBlock.elements).toHaveLength(1);
  });

  it("records a Slack failure without throwing when the webhook returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve("server error") });
    const logger = makeMockLogger();
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await svc.sendHumanRequest(buildPayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("still records a Slack failure when reading the error body itself fails", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.reject(new Error("stream closed")),
    });
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeMockLogger() as never,
    );

    const result = await svc.sendHumanRequest(buildPayload());
    expect(result.slack.error).toContain("503");
  });

  it("records a Slack failure when fetch itself rejects", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeMockLogger() as never,
    );

    const result = await svc.sendHumanRequest(buildPayload());
    expect(result.slack.error).toBe("network down");
  });

  it("sends an email via Resend with recipients split/trimmed from a comma-separated list", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      { emailFrom: "bot@agentforge.dev", emailTo: "a@b.com, c@d.com", resendApiKey: "key-123" },
      makeMockLogger() as never,
    );

    const result = await svc.sendHumanRequest(buildPayload({ context: "ctx", planConfidence: 0.9 }));

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer key-123" }),
      }),
    );
    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(["a@b.com", "c@d.com"]);
    expect(body.from).toBe("bot@agentforge.dev");
    expect(body.html).toContain("Plan confidence");
    expect(body.text).toContain("Plan confidence");
    expect(body.html).toContain("ENG-1");
  });

  it("escapes HTML-significant characters in the rendered email", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      { emailFrom: "bot@agentforge.dev", emailTo: "a@b.com", resendApiKey: "key" },
      makeMockLogger() as never,
    );

    await svc.sendHumanRequest(
      buildPayload({
        summary: `<script>alert("x")</script> & 'quotes'`,
        openQuestions: [{ id: "q1", question: "<b>bold?</b>", requiredForExecution: true }],
      }),
    );

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(body.html).not.toContain("<script>");
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).toContain("&amp;");
    expect(body.html).toContain("&#39;quotes&#39;");
    expect(body.html).toContain("[required]");
  });

  it("records an email failure without throwing when Resend returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422, text: () => Promise.resolve("bad request") });
    const logger = makeMockLogger();
    const svc = new NotificationService(
      { emailFrom: "bot@agentforge.dev", emailTo: "a@b.com", resendApiKey: "key" },
      logger as never,
    );

    const result = await svc.sendHumanRequest(buildPayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("422");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("attempts both Slack and email concurrently when both are configured", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      {
        emailFrom: "bot@agentforge.dev",
        emailTo: "a@b.com",
        resendApiKey: "key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      makeMockLogger() as never,
    );

    const result = await svc.sendHumanRequest(buildPayload());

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
  ] as const)("renders the correct label for reason %s", async (reason, label) => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeMockLogger() as never,
    );

    await svc.sendHumanRequest(buildPayload({ reason }));

    const [, init] = fetchMock.mock.calls[0]!;
    const body = JSON.parse(init.body);
    expect(body.text).toContain(label);
  });

  it("truncates very long context in both Slack and email bodies", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const svc = new NotificationService(
      {
        emailFrom: "bot@agentforge.dev",
        emailTo: "a@b.com",
        resendApiKey: "key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      makeMockLogger() as never,
    );
    const longContext = "x".repeat(3000);

    await svc.sendHumanRequest(buildPayload({ context: longContext }));

    const slackBody = JSON.parse(fetchMock.mock.calls[0]![1].body);
    const emailBody = JSON.parse(fetchMock.mock.calls[1]![1].body);
    expect(JSON.stringify(slackBody)).toContain("…");
    expect(emailBody.text).toContain("…");
    expect(emailBody.html).toContain("…");
  });
});
