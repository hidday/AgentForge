import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationConfig,
  type NotificationPayload,
} from "../../src/notifications/notificationService.js";
import type { Logger } from "../../src/utils/logger.js";

function makeLogger(): Logger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as Logger;
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "Needs human input.",
    linearIssue: {
      id: "lin-id-1",
      identifier: "LIN-1",
      title: "Fix the thing",
      url: "https://linear.app/issue/LIN-1",
    },
    runState: "AWAITING_HUMAN",
    runUrl: "https://foundry.example/runs/run-1",
    ...overrides,
  };
}

describe("NotificationService", () => {
  let logger: Logger;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    logger = makeLogger();
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("isConfigured", () => {
    it("is true when a slack webhook is configured", () => {
      const svc = new NotificationService(
        { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        logger,
      );
      expect(svc.isConfigured()).toBe(true);
    });

    it("is true when email recipient and resend API key are both configured", () => {
      const svc = new NotificationService(
        { emailFrom: "a@b.com", emailTo: "c@d.com", resendApiKey: "key" },
        logger,
      );
      expect(svc.isConfigured()).toBe(true);
    });

    it("is false when email recipient is set without a resend API key", () => {
      const svc = new NotificationService({ emailFrom: "a@b.com", emailTo: "c@d.com" }, logger);
      expect(svc.isConfigured()).toBe(false);
    });

    it("is false when nothing is configured", () => {
      const svc = new NotificationService({ emailFrom: "a@b.com" }, logger);
      expect(svc.isConfigured()).toBe(false);
    });
  });

  describe("sendHumanRequest", () => {
    it("attempts nothing and resolves when no channel is configured", async () => {
      const svc = new NotificationService({ emailFrom: "a@b.com" }, logger);
      const result = await svc.sendHumanRequest(makePayload());
      expect(result).toEqual({
        slack: { attempted: false, ok: false },
        email: { attempted: false, ok: false },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends a Slack webhook with the expected payload shape when configured", async () => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const config: NotificationConfig = {
        emailFrom: "a@b.com",
        slackWebhookUrl: "https://hooks.slack.com/x",
      };
      const svc = new NotificationService(config, logger);

      const result = await svc.sendHumanRequest(
        makePayload({
          planConfidence: 0.42,
          context: "some context",
          openQuestions: [
            { id: "q1", question: "Which approach?", requiredForExecution: true },
            { id: "q2", question: "Any constraints?", requiredForExecution: false },
          ],
        }),
      );

      expect(result.slack).toEqual({ attempted: true, ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://hooks.slack.com/x");
      expect(init.method).toBe("POST");
      const body = JSON.parse(init.body as string) as { text: string; blocks: unknown[] };
      expect(body.text).toContain("LIN-1");
      expect(body.text).toContain("Fix the thing");
      expect(JSON.stringify(body.blocks)).toContain("Which approach?");
      expect(JSON.stringify(body.blocks)).toContain("0.42");
    });

    it("records a slack failure without throwing when the webhook returns a non-ok response", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500, text: vi.fn().mockResolvedValue("boom") });
      const svc = new NotificationService(
        { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        logger,
      );

      const result = await svc.sendHumanRequest(makePayload());

      expect(result.slack.attempted).toBe(true);
      expect(result.slack.ok).toBe(false);
      expect(result.slack.error).toContain("500");
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1" }),
        "Slack notification failed",
      );
    });

    it("sends an email via Resend with the expected payload shape when configured", async () => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const config: NotificationConfig = {
        emailFrom: "AgentForge <a@b.com>",
        emailTo: "c@d.com, e@f.com",
        resendApiKey: "resend-key",
      };
      const svc = new NotificationService(config, logger);

      const result = await svc.sendHumanRequest(makePayload());

      expect(result.email).toEqual({ attempted: true, ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe("https://api.resend.com/emails");
      const headers = init.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer resend-key");
      const body = JSON.parse(init.body as string) as {
        from: string;
        to: string[];
        subject: string;
        html: string;
        text: string;
      };
      expect(body.from).toBe("AgentForge <a@b.com>");
      expect(body.to).toEqual(["c@d.com", "e@f.com"]);
      expect(body.subject).toContain("LIN-1");
      expect(body.html).toContain("Fix the thing");
      expect(body.text).toContain("Fix the thing");
    });

    it("records an email failure without throwing when Resend returns a non-ok response", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 422,
        text: vi.fn().mockResolvedValue("invalid"),
      });
      const svc = new NotificationService(
        { emailFrom: "a@b.com", emailTo: "c@d.com", resendApiKey: "key" },
        logger,
      );

      const result = await svc.sendHumanRequest(makePayload());

      expect(result.email.attempted).toBe(true);
      expect(result.email.ok).toBe(false);
      expect(result.email.error).toContain("422");
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1" }),
        "Email notification failed",
      );
    });

    it("sends both slack and email concurrently when both are configured, and reports mixed results", async () => {
      fetchMock.mockImplementation((url: string) => {
        if (url.includes("slack")) {
          return Promise.resolve({ ok: true, text: vi.fn() });
        }
        return Promise.resolve({ ok: false, status: 500, text: vi.fn().mockResolvedValue("err") });
      });
      const svc = new NotificationService(
        {
          emailFrom: "a@b.com",
          emailTo: "c@d.com",
          resendApiKey: "key",
          slackWebhookUrl: "https://hooks.slack.com/x",
        },
        logger,
      );

      const result = await svc.sendHumanRequest(makePayload());

      expect(result.slack).toEqual({ attempted: true, ok: true });
      expect(result.email.attempted).toBe(true);
      expect(result.email.ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("falls back to String(err) when a non-Error is thrown by fetch", async () => {
      fetchMock.mockRejectedValue("network down");
      const svc = new NotificationService(
        { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        logger,
      );

      const result = await svc.sendHumanRequest(makePayload());

      expect(result.slack.ok).toBe(false);
      expect(result.slack.error).toBe("network down");
    });

    it.each([
      ["plan_ambiguous", "ambiguous"],
      ["plan_low_confidence", "low confidence"],
      ["impl_rejected", "rejected by agent"],
      ["impl_uncertain", "uncertain"],
      ["other", "Human intervention requested"],
    ] as const)("renders the reason label for %s", async (reason, expectedSubstring) => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const svc = new NotificationService(
        { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        logger,
      );

      await svc.sendHumanRequest(makePayload({ reason }));

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const body = JSON.parse(init.body as string) as { text: string };
      expect(body.text).toContain(expectedSubstring);
    });

    it("handles a missing linear issue title and url gracefully", async () => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const svc = new NotificationService(
        {
          emailFrom: "a@b.com",
          emailTo: "c@d.com",
          resendApiKey: "key",
          slackWebhookUrl: "https://hooks.slack.com/x",
        },
        logger,
      );

      const result = await svc.sendHumanRequest(
        makePayload({
          linearIssue: { id: "lin-id-1", title: null, url: null },
        }),
      );

      expect(result.slack.ok).toBe(true);
      expect(result.email.ok).toBe(true);
      const slackBody = JSON.parse(
        (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
      ) as { text: string; blocks: unknown[] };
      expect(slackBody.text).toContain("(untitled)");
      expect(JSON.stringify(slackBody.blocks)).not.toContain("Open Linear issue");
    });

    it("escapes HTML-significant characters in the rendered email", async () => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const svc = new NotificationService(
        { emailFrom: "a@b.com", emailTo: "c@d.com", resendApiKey: "key" },
        logger,
      );

      await svc.sendHumanRequest(
        makePayload({
          summary: `<script>alert("x")</script> & 'quoted'`,
        }),
      );

      const body = JSON.parse(
        (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
      ) as { html: string };
      expect(body.html).not.toContain("<script>alert");
      expect(body.html).toContain("&lt;script&gt;");
      expect(body.html).toContain("&amp;");
      expect(body.html).toContain("&#39;quoted&#39;");
    });

    it("includes plan confidence and open questions in the plain-text email body", async () => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const svc = new NotificationService(
        { emailFrom: "a@b.com", emailTo: "c@d.com", resendApiKey: "key" },
        logger,
      );

      await svc.sendHumanRequest(
        makePayload({
          planConfidence: 0.77,
          openQuestions: [
            { id: "q1", question: "Which approach?", requiredForExecution: true },
            { id: "q2", question: "Any constraints?", requiredForExecution: false },
          ],
        }),
      );

      const body = JSON.parse(
        (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
      ) as { text: string };
      expect(body.text).toContain("Plan confidence: 0.77");
      expect(body.text).toContain("Open questions:");
      expect(body.text).toContain("[required] Which approach?");
      expect(body.text).toContain("Any constraints?");
    });

    it("truncates long context in both slack and email rendering", async () => {
      fetchMock.mockResolvedValue({ ok: true, text: vi.fn() });
      const svc = new NotificationService(
        {
          emailFrom: "a@b.com",
          emailTo: "c@d.com",
          resendApiKey: "key",
          slackWebhookUrl: "https://hooks.slack.com/x",
        },
        logger,
      );

      const longContext = "x".repeat(3000);
      await svc.sendHumanRequest(makePayload({ context: longContext }));

      const slackBody = JSON.parse(
        (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
      ) as { blocks: unknown[] };
      expect(JSON.stringify(slackBody.blocks)).toContain("…");

      const emailBody = JSON.parse(
        (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string,
      ) as { html: string; text: string };
      expect(emailBody.html).toContain("…");
      expect(emailBody.text).toContain("…");
    });
  });
});
