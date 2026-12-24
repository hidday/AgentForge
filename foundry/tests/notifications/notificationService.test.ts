import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NotificationService, type NotificationPayload } from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan has ambiguous requirements.",
    linearIssue: { id: "LIN-1", identifier: "ENG-1", title: "Fix the thing", url: "https://linear.app/x" },
    runState: "HumanClarificationNeeded",
    runUrl: "https://app.example.com/runs/run-1",
    ...overrides,
  };
}

function okResponse(): Response {
  return { ok: true, status: 200, text: () => Promise.resolve("") } as unknown as Response;
}

function failResponse(status: number, body = "error body"): Response {
  return { ok: false, status, text: () => Promise.resolve(body) } as unknown as Response;
}

describe("NotificationService.isConfigured", () => {
  it("is true when a Slack webhook URL is configured", () => {
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "a@b.com" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are configured", () => {
    const svc = new NotificationService(
      { emailTo: "a@b.com", emailFrom: "from@b.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is false when emailTo is set but resendApiKey is missing", () => {
    const svc = new NotificationService({ emailTo: "a@b.com", emailFrom: "from@b.com" }, makeLogger() as never);
    expect(svc.isConfigured()).toBe(false);
  });

  it("is false when nothing is configured", () => {
    const svc = new NotificationService({ emailFrom: "from@b.com" }, makeLogger() as never);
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
    const svc = new NotificationService({ emailFrom: "from@b.com" }, makeLogger() as never);

    const result = await svc.sendHumanRequest(makePayload());

    expect(result).toEqual({ slack: { attempted: false, ok: false }, email: { attempted: false, ok: false } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends only Slack when only the webhook URL is configured, with confidence and questions fields", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        openQuestions: [
          { id: "q1", question: "What about edge cases?", requiredForExecution: true },
          { id: "q2", question: "Any style preference?", requiredForExecution: false },
        ],
        context: "some extra context",
      }),
    );

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: false, ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://hooks.slack.com/x");
    const body = JSON.parse((init as { body: string }).body);
    expect(body.text).toContain("ENG-1");
    expect(JSON.stringify(body.blocks)).toContain("Plan confidence");
    expect(JSON.stringify(body.blocks)).toContain("Open questions");
    expect(JSON.stringify(body.blocks)).toContain("Context");
  });

  it("records a Slack failure (non-ok response) without throwing, and logs a warning", async () => {
    fetchMock.mockResolvedValue(failResponse(500, "server exploded"));
    const logger = makeLogger();
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      logger as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("Slack webhook returned 500");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Slack notification failed",
    );
  });

  it("sends only email when emailTo and resendApiKey are both configured, splitting multiple recipients", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { emailTo: "a@b.com, c@d.com", emailFrom: "from@b.com", resendApiKey: "key123" },
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload({ planConfidence: 0.9, context: "ctx" }));

    expect(result.email).toEqual({ attempted: true, ok: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init as { headers: Record<string, string> }).headers.Authorization).toBe("Bearer key123");
    const body = JSON.parse((init as { body: string }).body);
    expect(body.to).toEqual(["a@b.com", "c@d.com"]);
    expect(body.html).toContain("Fix the thing");
    expect(body.text).toContain("Plan confidence: 0.90");
  });

  it("records an email failure (non-ok response) without throwing", async () => {
    fetchMock.mockResolvedValue(failResponse(422, "bad request"));
    const svc = new NotificationService(
      { emailTo: "a@b.com", emailFrom: "from@b.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("Resend returned 422");
  });

  it("sends both Slack and email concurrently when both are configured", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      {
        slackWebhookUrl: "https://hooks.slack.com/x",
        emailTo: "a@b.com",
        emailFrom: "from@b.com",
        resendApiKey: "key",
      },
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(true);
    expect(result.email.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("falls back to the generic error string when response.text() itself rejects", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 503, text: () => Promise.reject(new Error("no body")) });
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      makeLogger() as never,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.error).toContain("Slack webhook returned 503");
  });

  it("includes an 'Open Linear issue' button only when the linear issue has a url", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(
      makePayload({ linearIssue: { id: "LIN-2", title: "No url issue", url: null } }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const actionsBlock = body.blocks.find((b: { type: string }) => b.type === "actions");
    expect(actionsBlock.elements).toHaveLength(1);
  });

  it.each([
    ["plan_ambiguous", "ambiguous"],
    ["plan_low_confidence", "low confidence"],
    ["impl_rejected", "rejected by agent"],
    ["impl_uncertain", "uncertain"],
    ["other", "Human intervention requested"],
  ] as const)("renders the correct label for reason=%s", async (reason, expectedSubstring) => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(makePayload({ reason }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.text).toContain(expectedSubstring);
  });

  it("falls back to '(untitled)' when the linear issue has no title", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(makePayload({ linearIssue: { id: "LIN-3", title: null, url: null } }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.text).toContain("(untitled)");
  });

  it("truncates very long context in the Slack message", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { slackWebhookUrl: "https://hooks.slack.com/x", emailFrom: "from@b.com" },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(makePayload({ context: "x".repeat(2000) }));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    const contextBlock = body.blocks.find((b: { text?: { text: string } }) =>
      b.text?.text?.startsWith("*Context:*"),
    );
    expect(contextBlock.text.text.length).toBeLessThan(1600);
    expect(contextBlock.text.text).toContain("…");
  });

  it("escapes HTML-significant characters in the email body", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const svc = new NotificationService(
      { emailTo: "a@b.com", emailFrom: "from@b.com", resendApiKey: "key" },
      makeLogger() as never,
    );

    await svc.sendHumanRequest(
      makePayload({ linearIssue: { id: "LIN-4", title: '<script>alert("x")</script>', url: null } }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.html).not.toContain("<script>alert");
    expect(body.html).toContain("&lt;script&gt;");
  });
});
