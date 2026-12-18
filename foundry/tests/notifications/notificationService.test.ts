import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NotificationService, type NotificationPayload } from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { warn: vi.fn() } as unknown as import("../../src/utils/logger.js").Logger;
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan has ambiguous scope.",
    linearIssue: { id: "issue-1", identifier: "LIN-1", title: "Add auth", url: "https://linear.app/issue/LIN-1" },
    runState: "AwaitingApproval",
    runUrl: "https://app.example.com/runs/run-1",
    ...overrides,
  };
}

describe("NotificationService", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("isConfigured", () => {
    it("returns false when neither slack nor email is configured", () => {
      const service = new NotificationService({ emailFrom: "noreply@example.com" }, makeLogger());
      expect(service.isConfigured()).toBe(false);
    });

    it("returns true when a slack webhook is configured", () => {
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        makeLogger(),
      );
      expect(service.isConfigured()).toBe(true);
    });

    it("returns true only when BOTH emailTo and resendApiKey are present", () => {
      const onlyEmailTo = new NotificationService(
        { emailFrom: "noreply@example.com", emailTo: "ops@example.com" },
        makeLogger(),
      );
      expect(onlyEmailTo.isConfigured()).toBe(false);

      const both = new NotificationService(
        { emailFrom: "noreply@example.com", emailTo: "ops@example.com", resendApiKey: "key" },
        makeLogger(),
      );
      expect(both.isConfigured()).toBe(true);
    });
  });

  describe("sendHumanRequest", () => {
    it("attempts neither channel when nothing is configured", async () => {
      const service = new NotificationService({ emailFrom: "noreply@example.com" }, makeLogger());
      const result = await service.sendHumanRequest(makePayload());
      expect(result).toEqual({
        slack: { attempted: false, ok: false },
        email: { attempted: false, ok: false },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("sends a Slack webhook request and reports ok on 2xx response", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        makeLogger(),
      );
      const result = await service.sendHumanRequest(makePayload());

      expect(result.slack).toEqual({ attempted: true, ok: true });
      expect(result.email).toEqual({ attempted: false, ok: false });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://hooks.slack.com/x");
      const body = JSON.parse(init.body as string) as { text: string; blocks: unknown[] };
      expect(body.text).toContain("LIN-1");
      expect(body.text).toContain("Add auth");
      expect(body.blocks.length).toBeGreaterThan(0);
    });

    it("records a Slack error (non-2xx) without throwing, and logs a warning", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve("boom") });
      const logger = makeLogger();
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        logger,
      );
      const result = await service.sendHumanRequest(makePayload());

      expect(result.slack.attempted).toBe(true);
      expect(result.slack.ok).toBe(false);
      expect(result.slack.error).toContain("500");
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it("records a Slack error when fetch itself rejects (network failure)", async () => {
      fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        makeLogger(),
      );
      const result = await service.sendHumanRequest(makePayload());
      expect(result.slack.ok).toBe(false);
      expect(result.slack.error).toBe("ECONNREFUSED");
    });

    it("sends an email via Resend, splitting comma-separated recipients", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", emailTo: "a@example.com, b@example.com", resendApiKey: "key-123" },
        makeLogger(),
      );
      const result = await service.sendHumanRequest(makePayload());

      expect(result.email).toEqual({ attempted: true, ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.resend.com/emails");
      expect(init.headers.Authorization).toBe("Bearer key-123");
      const body = JSON.parse(init.body as string) as { to: string[]; html: string; text: string };
      expect(body.to).toEqual(["a@example.com", "b@example.com"]);
      expect(body.html).toContain("Add auth");
      expect(body.text).toContain("Add auth");
    });

    it("records an email error on non-2xx response", async () => {
      fetchMock.mockResolvedValue({ ok: false, status: 422, text: () => Promise.resolve("invalid") });
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", emailTo: "a@example.com", resendApiKey: "key" },
        makeLogger(),
      );
      const result = await service.sendHumanRequest(makePayload());
      expect(result.email.ok).toBe(false);
      expect(result.email.error).toContain("422");
    });

    it("attempts both channels concurrently when both are configured", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const service = new NotificationService(
        {
          emailFrom: "noreply@example.com",
          slackWebhookUrl: "https://hooks.slack.com/x",
          emailTo: "a@example.com",
          resendApiKey: "key",
        },
        makeLogger(),
      );
      const result = await service.sendHumanRequest(makePayload());
      expect(result.slack).toEqual({ attempted: true, ok: true });
      expect(result.email).toEqual({ attempted: true, ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("includes plan confidence and required-question counts in the Slack payload when present", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        makeLogger(),
      );
      await service.sendHumanRequest(
        makePayload({
          planConfidence: 0.42,
          openQuestions: [
            { id: "q1", question: "What auth provider?", requiredForExecution: true },
            { id: "q2", question: "Any rate limiting?", requiredForExecution: false },
          ],
        }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { blocks: unknown[] };
      const serialized = JSON.stringify(body.blocks);
      expect(serialized).toContain("0.42");
      expect(serialized).toContain("2 (1 required)");
      expect(serialized).toContain("What auth provider?");
    });

    it("falls back to the raw issue id and '(untitled)' when identifier/title are missing", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        makeLogger(),
      );
      await service.sendHumanRequest(
        makePayload({ linearIssue: { id: "issue-raw", title: null, url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { text: string; blocks: unknown[] };
      expect(body.text).toContain("issue-raw");
      expect(body.text).toContain("(untitled)");
      // No Linear issue url means only the "Open run" action button is present.
      const actionsBlock = body.blocks.find(
        (b): b is { type: "actions"; elements: unknown[] } =>
          typeof b === "object" && b !== null && (b as { type?: string }).type === "actions",
      );
      expect(actionsBlock?.elements).toHaveLength(1);
    });

    it("truncates long context text and escapes HTML in the rendered email", async () => {
      fetchMock.mockResolvedValue({ ok: true });
      const service = new NotificationService(
        { emailFrom: "noreply@example.com", emailTo: "a@example.com", resendApiKey: "key" },
        makeLogger(),
      );
      const longContext = "x".repeat(2500);
      await service.sendHumanRequest(
        makePayload({ context: longContext, summary: "<script>alert(1)</script>" }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0][1].body as string) as { html: string; text: string };
      expect(body.html).not.toContain("x".repeat(2001));
      expect(body.html).toContain("…");
      expect(body.html).toContain("&lt;script&gt;");
      expect(body.html).not.toContain("<script>alert(1)</script>");
      expect(body.text).toContain("…");
    });
  });
});
