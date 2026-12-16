import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationConfig,
  type NotificationPayload,
  type HumanRequestReason,
} from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan is unclear about the API contract.",
    linearIssue: {
      id: "issue-1",
      identifier: "ENG-1",
      title: "Add login flow",
      url: "https://linear.app/team/issue/ENG-1",
    },
    runState: "AwaitingPlanApproval",
    runUrl: "https://dashboard.example.com/runs/run-1",
    ...overrides,
  };
}

function okResponse(): Response {
  return { ok: true, status: 200, text: () => Promise.resolve("") } as unknown as Response;
}

function errorResponse(status: number, body: string): Response {
  return { ok: false, status, text: () => Promise.resolve(body) } as unknown as Response;
}

describe("NotificationService.isConfigured", () => {
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
  });

  it("is false when nothing is configured", () => {
    const service = new NotificationService({ emailFrom: "bot@example.com" }, logger as never);
    expect(service.isConfigured()).toBe(false);
  });

  it("is true when a slack webhook url is set", () => {
    const service = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are set", () => {
    const service = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      logger as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is false when only emailTo is set without an api key", () => {
    const service = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com" },
      logger as never,
    );
    expect(service.isConfigured()).toBe(false);
  });

  it("is false when only resendApiKey is set without a recipient", () => {
    const service = new NotificationService(
      { emailFrom: "bot@example.com", resendApiKey: "key" },
      logger as never,
    );
    expect(service.isConfigured()).toBe(false);
  });
});

describe("NotificationService.sendHumanRequest", () => {
  let logger: ReturnType<typeof makeLogger>;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    logger = makeLogger();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function makeConfig(overrides: Partial<NotificationConfig> = {}): NotificationConfig {
    return { emailFrom: "bot@example.com", ...overrides };
  }

  it("does not attempt any channel when none are configured", async () => {
    const service = new NotificationService(makeConfig(), logger as never);
    const result = await service.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a slack message and reports ok on success", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: false, ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://hooks.slack.com/x");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body as string) as { text: string; blocks: unknown[] };
    expect(body.text).toContain("ENG-1");
    expect(body.text).toContain("Add login flow");
  });

  it("marks slack as failed (without throwing) when the webhook responds with a non-ok status", async () => {
    fetchMock.mockResolvedValue(errorResponse(500, "internal error"));
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(result.slack.error).toContain("internal error");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("marks slack as failed when fetch itself rejects (network error)", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("ECONNREFUSED");
  });

  it("marks slack as failed with a stringified error when the rejection is not an Error", async () => {
    fetchMock.mockRejectedValue("weird failure");
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.error).toBe("weird failure");
  });

  it("sends an email via Resend and reports ok on success", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com, b@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer resend-key");
    const body = JSON.parse(init.body as string) as { to: string[]; from: string; subject: string };
    expect(body.to).toEqual(["a@example.com", "b@example.com"]);
    expect(body.from).toBe("bot@example.com");
    expect(body.subject).toContain("ENG-1");
  });

  it("filters out empty entries when splitting multiple email recipients", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com,, b@example.com ,", resendApiKey: "resend-key" }),
      logger as never,
    );

    await service.sendHumanRequest(makePayload());

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { to: string[] };
    expect(body.to).toEqual(["a@example.com", "b@example.com"]);
  });

  it("marks email as failed when Resend responds with a non-ok status", async () => {
    fetchMock.mockResolvedValue(errorResponse(422, "invalid recipient"));
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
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

  it("marks email as failed when fetch rejects", async () => {
    fetchMock.mockRejectedValue(new Error("DNS failure"));
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("DNS failure");
  });

  it("marks email as failed with a stringified error when the rejection is not an Error", async () => {
    fetchMock.mockRejectedValue("weird email failure");
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("weird email failure");
  });

  it("sends both slack and email concurrently and reports both results independently", async () => {
    fetchMock.mockResolvedValueOnce(okResponse()).mockResolvedValueOnce(errorResponse(500, "oops"));
    const service = new NotificationService(
      makeConfig({
        slackWebhookUrl: "https://hooks.slack.com/x",
        emailTo: "a@example.com",
        resendApiKey: "resend-key",
      }),
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.slack.ok).toBe(true);
    expect(result.email.ok).toBe(false);
  });

  it("includes plan confidence and open questions in the slack payload when present", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        openQuestions: [
          { id: "q1", question: "Should we support OAuth?", requiredForExecution: true },
          { id: "q2", question: "What about rate limiting?", requiredForExecution: false },
        ],
        context: "Extra background information.",
      }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: { text?: { text: string } }[] };
    const serialized = JSON.stringify(body.blocks);
    expect(serialized).toContain("0.42");
    expect(serialized).toContain("2 (1 required)");
    expect(serialized).toContain("Should we support OAuth");
    expect(serialized).toContain("Extra background information.");
    expect(serialized).toContain("Open Linear issue");
  });

  it("omits the Linear issue button in slack when no issue url is present", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: null, url: null } }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: unknown[] };
    const serialized = JSON.stringify(body.blocks);
    expect(serialized).not.toContain("Open Linear issue");
    expect(serialized).toContain("(untitled)");
  });

  it("truncates a long slack context block to 1500 characters", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    const longContext = "x".repeat(2000);
    await service.sendHumanRequest(makePayload({ context: longContext }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: { text?: { text: string } }[] };
    const contextBlock = body.blocks.find((b) => b.text?.text.includes("*Context:*"));
    expect(contextBlock?.text?.text.length).toBeLessThan(1600);
    expect(contextBlock?.text?.text).toContain("…");
  });

  it("limits the number of open questions rendered in slack to 3", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
      logger as never,
    );

    const openQuestions = Array.from({ length: 5 }, (_, i) => ({
      id: `q${String(i)}`,
      question: `Question number ${String(i)}`,
      requiredForExecution: false,
    }));
    await service.sendHumanRequest(makePayload({ openQuestions }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: { text?: { text: string } }[] };
    const serialized = JSON.stringify(body.blocks);
    expect(serialized).toContain("Question number 0");
    expect(serialized).toContain("Question number 2");
    expect(serialized).not.toContain("Question number 4");
  });

  const reasons: HumanRequestReason[] = [
    "plan_ambiguous",
    "plan_low_confidence",
    "impl_rejected",
    "impl_uncertain",
    "other",
  ];
  for (const reason of reasons) {
    it(`renders a human-readable label for reason "${reason}"`, async () => {
      fetchMock.mockResolvedValue(okResponse());
      const service = new NotificationService(
        makeConfig({ slackWebhookUrl: "https://hooks.slack.com/x" }),
        logger as never,
      );

      await service.sendHumanRequest(makePayload({ reason }));

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text.length).toBeGreaterThan(0);
      expect(body.text).not.toContain("undefined");
    });
  }

  it("escapes HTML special characters in the rendered email body", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    await service.sendHumanRequest(
      makePayload({
        linearIssue: {
          id: "issue-1",
          identifier: "ENG-1",
          title: '<script>alert("x")</script>',
          url: "https://linear.app/team/issue/ENG-1",
        },
      }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string; text: string };
    expect(body.html).not.toContain("<script>alert");
    expect(body.html).toContain("&lt;script&gt;");
    // The plain-text variant is not HTML-escaped.
    expect(body.text).toContain('<script>alert("x")</script>');
  });

  it("includes plan confidence, context and open questions in both the email html and text bodies", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.65,
        context: "Some extra context for the reviewer.",
        openQuestions: [{ id: "q1", question: "Is this safe?", requiredForExecution: true }],
      }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string; text: string };
    expect(body.html).toContain("0.65");
    expect(body.html).toContain("Some extra context for the reviewer.");
    expect(body.html).toContain("Is this safe?");
    expect(body.text).toContain("0.65");
    expect(body.text).toContain("Some extra context for the reviewer.");
    expect(body.text).toContain("Is this safe?");
  });

  it("omits optional sections from the email text body when absent", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: null, url: null } }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { text: string };
    expect(body.text).not.toContain("Plan confidence");
    expect(body.text).not.toContain("Context:");
    expect(body.text).not.toContain("Open questions:");
    expect(body.text).not.toContain("Linear:");
    expect(body.text).toContain("(untitled)");
  });

  it("truncates a long email context block to 2000 characters", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    const longContext = "y".repeat(3000);
    await service.sendHumanRequest(makePayload({ context: longContext }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string; text: string };
    expect(body.text).toContain("…");
    expect(body.html).toContain("…");
  });

  it("limits the number of open questions rendered in the email to 5", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const service = new NotificationService(
      makeConfig({ emailTo: "a@example.com", resendApiKey: "resend-key" }),
      logger as never,
    );

    const openQuestions = Array.from({ length: 7 }, (_, i) => ({
      id: `q${String(i)}`,
      question: `Question number ${String(i)}`,
      requiredForExecution: false,
    }));
    await service.sendHumanRequest(makePayload({ openQuestions }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string; text: string };
    expect(body.text).toContain("Question number 4");
    expect(body.text).not.toContain("Question number 5");
    expect(body.html).toContain("Question number 4");
    expect(body.html).not.toContain("Question number 5");
  });
});
