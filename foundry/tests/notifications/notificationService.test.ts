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
    summary: "Needs review",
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
  it("is false when neither slack nor email are configured", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com" } as NotificationConfig,
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(false);
  });

  it("is true when a slack webhook url is configured", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is true when both emailTo and resendApiKey are configured", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com", resendApiKey: "key" },
      makeLogger() as never,
    );
    expect(service.isConfigured()).toBe(true);
  });

  it("is false when only emailTo is set without an API key", () => {
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com" },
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

  it("attempts nothing and resolves with both unattempted when unconfigured", async () => {
    const service = new NotificationService({ emailFrom: "a@b.com" }, makeLogger() as never);
    const result = await service.sendHumanRequest(makePayload());
    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts to the slack webhook and reports ok on a 200 response", async () => {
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
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      text: string;
    };
    expect(body.text).toContain("LIN-1");
  });

  it("records a slack error and logs a warning when the webhook returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve("server error") });
    const logger = makeLogger();
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toContain("500");
    expect(logger.warn).toHaveBeenCalled();
  });

  it("records a slack error when fetch itself rejects", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: false, error: "network down" });
  });

  it("stringifies a non-Error slack rejection", async () => {
    fetchMock.mockRejectedValue("dns failure");
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack).toEqual({ attempted: true, ok: false, error: "dns failure" });
  });

  it("stringifies a non-Error email rejection", async () => {
    fetchMock.mockRejectedValue("dns failure");
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: false, error: "dns failure" });
  });

  it("posts to the Resend API and reports ok on success", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com, lead@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email).toEqual({ attempted: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer re_key" }),
      }),
    );
    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      to: string[];
    };
    expect(body.to).toEqual(["team@b.com", "lead@b.com"]);
  });

  it("records an email error when Resend returns a non-ok response", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 422, text: () => Promise.resolve("bad request") });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("422");
  });

  it("sends both slack and email concurrently when both are configured", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      {
        emailFrom: "a@b.com",
        emailTo: "team@b.com",
        resendApiKey: "re_key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      makeLogger() as never,
    );

    const result = await service.sendHumanRequest(makePayload());

    expect(result.slack.ok).toBe(true);
    expect(result.email.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("includes plan confidence and open questions in the slack payload when present", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        openQuestions: [
          { id: "q1", question: "Should we use OAuth?", requiredForExecution: true },
          { id: "q2", question: "Rate limits?", requiredForExecution: false },
        ],
        context: "Some extra context about the ambiguity.",
      }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      blocks: unknown[];
    };
    const serialized = JSON.stringify(body.blocks);
    expect(serialized).toContain("0.42");
    expect(serialized).toContain("Should we use OAuth?");
    expect(serialized).toContain("required");
    expect(serialized).toContain("Some extra context");
  });

  it("truncates a very long context string in the slack payload", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    const longContext = "x".repeat(2000);

    await service.sendHumanRequest(makePayload({ context: longContext }));

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      blocks: unknown[];
    };
    const serialized = JSON.stringify(body.blocks);
    expect(serialized).toContain("\u2026");
    expect(serialized.length).toBeLessThan(longContext.length + 500);
  });

  it("falls back to id and '(untitled)' in the slack title when identifier/title are missing", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        linearIssue: { id: "issue-raw-id", identifier: undefined, title: null, url: null },
      }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      text: string;
      blocks: unknown[];
    };
    expect(body.text).toContain("issue-raw-id");
    expect(body.text).toContain("(untitled)");
    expect(JSON.stringify(body.blocks)).not.toContain("Open Linear issue");
  });

  it("renders a distinct title for every HumanRequestReason value", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger() as never,
    );
    const reasons: NotificationPayload["reason"][] = [
      "plan_ambiguous",
      "plan_low_confidence",
      "impl_rejected",
      "impl_uncertain",
      "other",
    ];
    const titles = new Set<string>();

    for (const reason of reasons) {
      fetchMock.mockClear();
      await service.sendHumanRequest(makePayload({ reason }));
      const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
        text: string;
      };
      titles.add(body.text);
    }

    expect(titles.size).toBe(reasons.length);
  });

  it("omits the Linear link in the rendered email HTML when the issue has no url", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", identifier: "LIN-1", title: "T", url: null } }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      html: string;
    };
    expect(body.html).not.toContain("Open Linear issue");
  });

  it("renders HTML and text email bodies including questions, context and confidence", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.9,
        context: "<script>alert(1)</script>",
        openQuestions: [
          { id: "q1", question: "OK?", requiredForExecution: true },
          { id: "q2", question: "Also fine?", requiredForExecution: false },
        ],
      }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      html: string;
      text: string;
      subject: string;
    };
    expect(body.html).not.toContain("<script>alert(1)</script>");
    expect(body.html).toContain("&lt;script&gt;");
    expect(body.html).toContain("0.90");
    expect(body.text).toContain("Plan confidence: 0.90");
    expect(body.text).toContain("OK?");
    expect(body.text).toContain("- Also fine?");
    expect(body.subject).toContain("LIN-1");
  });

  it("falls back to the issue id and '(untitled)' in the email body when identifier/title are missing", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const service = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "team@b.com", resendApiKey: "re_key" },
      makeLogger() as never,
    );

    await service.sendHumanRequest(
      makePayload({
        linearIssue: { id: "raw-issue-id", identifier: undefined, title: null, url: null },
      }),
    );

    const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body) as {
      html: string;
      text: string;
    };
    expect(body.html).toContain("raw-issue-id");
    expect(body.html).toContain("(untitled)");
    expect(body.text).toContain("raw-issue-id: (untitled)");
  });
});
