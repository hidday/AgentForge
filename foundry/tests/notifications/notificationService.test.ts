import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationConfig,
  type NotificationPayload,
} from "../../src/notifications/notificationService.js";
import type { Logger } from "../../src/utils/logger.js";

function makeLogger(): { warn: ReturnType<typeof vi.fn> } & Logger {
  return {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    child: () => makeLogger(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan is unclear on auth strategy.",
    runState: "PlanReview",
    runUrl: "https://agentforge.example/runs/run-1",
    linearIssue: {
      id: "issue-1",
      identifier: "PRY-42",
      title: "Add login flow",
      url: "https://linear.app/team/issue/PRY-42",
    },
    ...overrides,
  };
}

describe("NotificationService.isConfigured", () => {
  it("returns false when neither slack nor email is configured", () => {
    const svc = new NotificationService({ emailFrom: "bot@example.com" }, makeLogger());
    expect(svc.isConfigured()).toBe(false);
  });

  it("returns true when a slack webhook is configured", () => {
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("returns true when both emailTo and resendApiKey are configured", () => {
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@b.com", resendApiKey: "key" },
      makeLogger(),
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("returns false when only emailTo is set without an API key", () => {
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@b.com" },
      makeLogger(),
    );
    expect(svc.isConfigured()).toBe(false);
  });

  it("returns false when only resendApiKey is set without a recipient", () => {
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", resendApiKey: "key" },
      makeLogger(),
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
    const svc = new NotificationService({ emailFrom: "bot@example.com" }, makeLogger());
    const result = await svc.sendHumanRequest(makePayload());

    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts to the slack webhook and reports success", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const logger = makeLogger();
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: false, ok: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://hooks.slack.test/abc");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");

    const body = JSON.parse(init.body as string) as {
      text: string;
      blocks: unknown[];
    };
    expect(body.text).toContain("PRY-42");
    expect(body.text).toContain("Add login flow");
    expect(body.text).toContain("Plan needs review (ambiguous)");
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("includes plan confidence and open questions in the slack payload, capped at 3 questions", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    const payload = makePayload({
      planConfidence: 0.42,
      openQuestions: [
        { id: "q1", question: "Which DB?", requiredForExecution: true },
        { id: "q2", question: "Which auth provider?", requiredForExecution: false },
        { id: "q3", question: "Which cache?", requiredForExecution: true },
        { id: "q4", question: "Which queue?", requiredForExecution: false },
      ],
    });

    await svc.sendHumanRequest(payload);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: Record<string, unknown>[] };
    const serialized = JSON.stringify(body.blocks);

    expect(serialized).toContain("0.42");
    expect(serialized).toContain("4 (2 required)");
    expect(serialized).toContain("[required] Which DB?");
    expect(serialized).toContain("Which cache?");
    expect(serialized).not.toContain("Which queue?");
  });

  it("truncates long context in the slack payload", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    const longContext = "x".repeat(2000);
    await svc.sendHumanRequest(makePayload({ context: longContext }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: Record<string, unknown>[] };
    const serialized = JSON.stringify(body.blocks);
    expect(serialized).toContain("…");
    expect(serialized).not.toContain("x".repeat(1500));
  });

  it("omits the Linear issue button when the issue has no url", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    await svc.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: "No url issue", url: null } }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { blocks: Record<string, unknown>[] };
    const actionsBlock = body.blocks.find((b) => b.type === "actions") as {
      elements: { text: { text: string } }[];
    };
    expect(actionsBlock.elements).toHaveLength(1);
    expect(actionsBlock.elements[0].text.text).toBe("Open run");
    // falls back to the raw id when no identifier is present
    expect(JSON.stringify(body)).toContain("issue-1");
  });

  it("marks slack as failed and logs a warning when the webhook returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      text: () => Promise.resolve("server exploded"),
    });
    const logger = makeLogger();
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.attempted).toBe(true);
    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(result.slack.error).toContain("server exploded");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: expect.stringContaining("500") }),
      "Slack notification failed",
    );
  });

  it("marks slack as failed when response.text() itself rejects", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.reject(new Error("stream closed")),
    });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("503");
  });

  it("marks slack as failed with the error message when fetch rejects outright", async () => {
    fetchMock.mockRejectedValue(new Error("network unreachable"));
    const logger = makeLogger();
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("network unreachable");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("renders '(untitled)' in the slack title when the linear issue has no title", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    await svc.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", identifier: "PRY-42", title: null, url: null } }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { text: string };
    expect(body.text).toContain("(untitled)");
  });

  it("marks slack as failed with a stringified error when fetch rejects with a non-Error", async () => {
    fetchMock.mockRejectedValue("boom");
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("boom");
  });

  it("posts to Resend with split/trimmed recipients and reports success", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      {
        emailFrom: "bot@example.com",
        emailTo: " a@example.com, b@example.com ,c@example.com",
        resendApiKey: "resend-key-123",
      },
      makeLogger(),
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer resend-key-123");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");

    const body = JSON.parse(init.body as string) as {
      from: string;
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(body.from).toBe("bot@example.com");
    expect(body.to).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
    expect(body.subject).toContain("PRY-42");
    expect(body.subject).toContain("[AgentForge]");
    expect(body.html).toContain("Add login flow");
    expect(body.text).toContain("Add login flow");
  });

  it("escapes HTML in the email body and renders untitled issues", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger(),
    );

    await svc.sendHumanRequest(
      makePayload({
        summary: "<script>alert(1)</script>",
        linearIssue: { id: "issue-9", title: null, url: null },
        context: "a".repeat(2500),
        planConfidence: 0.9,
        openQuestions: [
          { id: "q1", question: "Q1?", requiredForExecution: true },
          { id: "q2", question: "Q2?", requiredForExecution: false },
          { id: "q3", question: "Q3?", requiredForExecution: false },
          { id: "q4", question: "Q4?", requiredForExecution: false },
          { id: "q5", question: "Q5?", requiredForExecution: false },
          { id: "q6", question: "Q6?", requiredForExecution: false },
        ],
      }),
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { html: string; text: string };

    expect(body.html).not.toContain("<script>alert(1)</script>");
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).toContain("(untitled)");
    expect(body.html).toContain("0.90");
    expect(body.html).toContain("…");
    expect(body.html).not.toContain("Q6?");
    expect(body.html).toContain("Q5?");
    expect(body.text).toContain("(untitled)");
    expect(body.text).toContain("Q5?");
    expect(body.text).not.toContain("Q6?");
  });

  it("marks email as failed and logs a warning when Resend returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 422,
      text: () => Promise.resolve("invalid recipient"),
    });
    const logger = makeLogger();
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("422");
    expect(result.email.error).toContain("invalid recipient");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: expect.stringContaining("422") }),
      "Email notification failed",
    );
  });

  it("marks email as failed with the error message when fetch rejects outright", async () => {
    fetchMock.mockRejectedValue(new Error("dns failure"));
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger(),
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("dns failure");
  });

  it("marks email as failed with a stringified error when fetch rejects with a non-Error", async () => {
    fetchMock.mockRejectedValue("resend offline");
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger(),
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("resend offline");
  });

  it("sends both slack and email concurrently when both are configured, independently of each other's outcome", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url.includes("slack")) {
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve("") });
      }
      return Promise.resolve({
        ok: false,
        status: 500,
        text: () => Promise.resolve("resend down"),
      });
    });
    const logger = makeLogger();
    const svc = new NotificationService(
      {
        emailFrom: "bot@example.com",
        slackWebhookUrl: "https://hooks.slack.test/abc",
        emailTo: "a@example.com",
        resendApiKey: "key",
      },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email.attempted).toBe(true);
    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("500");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["plan_ambiguous", "Plan needs review (ambiguous)"],
    ["plan_low_confidence", "Plan needs review (low confidence)"],
    ["impl_rejected", "Implementation needs review (rejected by agent)"],
    ["impl_uncertain", "Implementation needs review (uncertain)"],
    ["other", "Human intervention requested"],
  ] as const)("renders the %s reason label correctly", async (reason, expectedLabel) => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("") });
    const svc = new NotificationService(
      { emailFrom: "bot@example.com", slackWebhookUrl: "https://hooks.slack.test/abc" },
      makeLogger(),
    );

    await svc.sendHumanRequest(makePayload({ reason }));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as { text: string };
    expect(body.text).toContain(expectedLabel);
  });
});
