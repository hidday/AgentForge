import { describe, it, expect, vi, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationPayload,
} from "../../src/notifications/notificationService.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "The plan has ambiguous requirements.",
    linearIssue: {
      id: "LIN-1",
      identifier: "ENG-42",
      title: "Add auth middleware",
      url: "https://linear.app/team/issue/ENG-42",
    },
    runState: "HumanClarificationNeeded",
    runUrl: "https://dashboard.example.com/runs/run-1",
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("NotificationService.sendHumanRequest - non-Error rejections", () => {
  it("stringifies a non-Error rejection from the Slack fetch call", async () => {
    const fetchMock = vi.fn().mockRejectedValue("DNS resolution failed");
    vi.stubGlobal("fetch", fetchMock);
    const logger = makeLogger();

    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.slack.attempted).toBe(true);
    expect(result.slack.ok).toBe(false);
    expect(result.slack.error).toBe("DNS resolution failed");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "DNS resolution failed" }),
      "Slack notification failed",
    );
  });

  it("stringifies a non-Error rejection from the Resend email fetch call", async () => {
    const fetchMock = vi.fn().mockRejectedValue("connection reset");
    vi.stubGlobal("fetch", fetchMock);
    const logger = makeLogger();

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@x.com", resendApiKey: "key" },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload());

    expect(result.email.attempted).toBe(true);
    expect(result.email.ok).toBe(false);
    expect(result.email.error).toBe("connection reset");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "connection reset" }),
      "Email notification failed",
    );
  });
});

describe("NotificationService.sendHumanRequest - email with an untitled Linear issue", () => {
  it("falls back to '(untitled)' in the email subject, html, and text bodies when the issue has no title", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@x.com", resendApiKey: "key" },
      makeLogger(),
    );

    await svc.sendHumanRequest(
      makePayload({
        linearIssue: { id: "LIN-9", identifier: "ENG-9", title: null, url: null },
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.subject).toContain("(untitled)");
    expect(body.html).toContain("ENG-9:</strong> (untitled)");
    expect(body.text).toContain("ENG-9: (untitled)");
  });
});
