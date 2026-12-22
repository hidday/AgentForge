import { describe, it, expect, vi, afterEach } from "vitest";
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

describe("NotificationService.isConfigured", () => {
  it("is false when neither slack nor email are configured", () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeLogger());
    expect(svc.isConfigured()).toBe(false);
  });

  it("is true when slackWebhookUrl is set", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger(),
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is true when emailTo and resendApiKey are both set", () => {
    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@x.com", resendApiKey: "key" },
      makeLogger(),
    );
    expect(svc.isConfigured()).toBe(true);
  });

  it("is false when only emailTo is set without resendApiKey", () => {
    const svc = new NotificationService({ emailFrom: "a@b.com", emailTo: "me@x.com" }, makeLogger());
    expect(svc.isConfigured()).toBe(false);
  });
});

describe("NotificationService.sendHumanRequest", () => {
  it("attempts nothing and resolves with not-attempted results when unconfigured", async () => {
    const svc = new NotificationService({ emailFrom: "a@b.com" }, makeLogger());
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await svc.sendHumanRequest(makePayload());

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({
      slack: { attempted: false, ok: false },
      email: { attempted: false, ok: false },
    });
  });

  it("posts to the slack webhook and reports ok on success", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const config: NotificationConfig = {
      emailFrom: "a@b.com",
      slackWebhookUrl: "https://hooks.slack.com/x",
    };
    const svc = new NotificationService(config, makeLogger());

    const result = await svc.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        openQuestions: [
          { id: "q1", question: "Which DB?", requiredForExecution: true },
          { id: "q2", question: "Which cache?", requiredForExecution: false },
        ],
        context: "x".repeat(2000),
      }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://hooks.slack.com/x");
    expect(init.method).toBe("POST");
    const body = JSON.parse(init.body);
    expect(body.text).toContain("ENG-42");
    expect(JSON.stringify(body.blocks)).toContain("Plan confidence");
    expect(JSON.stringify(body.blocks)).toContain("required");

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email).toEqual({ attempted: false, ok: false });
  });

  it("reports slack failure and logs a warning without throwing, on non-ok response", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      text: () => Promise.resolve("internal error"),
    });
    vi.stubGlobal("fetch", fetchMock);
    const logger = makeLogger();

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

  it("sends email via Resend to each comma-separated recipient and reports ok", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const svc = new NotificationService(
      {
        emailFrom: "AgentForge <bot@agentforge.dev>",
        emailTo: " a@x.com , b@x.com ",
        resendApiKey: "re_key",
      },
      makeLogger(),
    );

    const result = await svc.sendHumanRequest(makePayload({ reason: "impl_rejected" }));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer re_key");
    const body = JSON.parse(init.body);
    expect(body.to).toEqual(["a@x.com", "b@x.com"]);
    expect(body.subject).toContain("rejected");
    expect(body.html).toContain("auth middleware");
    expect(body.text).toContain("auth middleware");

    expect(result.email).toEqual({ attempted: true, ok: true });
  });

  it("reports email failure independently from slack when both are configured", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("resend")) {
        return Promise.resolve({ ok: false, status: 429, text: () => Promise.resolve("rate limited") });
      }
      return Promise.resolve({ ok: true, status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const logger = makeLogger();

    const svc = new NotificationService(
      {
        emailFrom: "a@b.com",
        emailTo: "me@x.com",
        resendApiKey: "key",
        slackWebhookUrl: "https://hooks.slack.com/x",
      },
      logger,
    );

    const result = await svc.sendHumanRequest(makePayload({ reason: "other" }));

    expect(result.slack).toEqual({ attempted: true, ok: true });
    expect(result.email.attempted).toBe(true);
    expect(result.email.ok).toBe(false);
    expect(result.email.error).toContain("429");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Email notification failed",
    );
  });

  it("renders every optional email HTML/text section when context, questions, confidence, and a Linear URL are all present", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@x.com", resendApiKey: "key" },
      makeLogger(),
    );

    await svc.sendHumanRequest(
      makePayload({
        planConfidence: 0.33,
        context: "Something went wrong during planning.",
        openQuestions: [
          { id: "q1", question: "Which DB?", requiredForExecution: true },
          { id: "q2", question: "Which cache?", requiredForExecution: false },
        ],
      }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.html).toContain("Plan confidence:</strong> 0.33");
    expect(body.html).toContain("Context:</strong>");
    expect(body.html).toContain("Something went wrong during planning.");
    expect(body.html).toContain("Open questions:</strong>");
    expect(body.html).toContain("<strong>[required]</strong>");
    expect(body.html).toContain("Open Linear issue");

    expect(body.text).toContain("Plan confidence: 0.33");
    expect(body.text).toContain("Context:");
    expect(body.text).toContain("Something went wrong during planning.");
    expect(body.text).toContain("Open questions:");
    expect(body.text).toContain("[required] Which DB?");
    expect(body.text).toContain("- Which cache?");
    expect(body.text).toContain("Linear: https://linear.app/team/issue/ENG-42");
  });

  it("omits every optional email HTML/text section when context, questions, confidence, and a Linear URL are all absent", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const svc = new NotificationService(
      { emailFrom: "a@b.com", emailTo: "me@x.com", resendApiKey: "key" },
      makeLogger(),
    );

    await svc.sendHumanRequest(
      makePayload({ linearIssue: { id: "LIN-1", title: "Add auth middleware", url: null } }),
    );

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.html).not.toContain("Plan confidence:");
    expect(body.html).not.toContain("Context:</strong>");
    expect(body.html).not.toContain("Open questions:</strong>");
    expect(body.html).not.toContain("Open Linear issue");

    expect(body.text).not.toContain("Plan confidence:");
    expect(body.text).not.toContain("Context:");
    expect(body.text).not.toContain("Open questions:");
    expect(body.text).not.toContain("Linear:");
  });

  it("renders all five reason labels distinctly and handles missing title/url/questions", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    const svc = new NotificationService(
      { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
      makeLogger(),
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
      await svc.sendHumanRequest(
        makePayload({
          reason,
          linearIssue: { id: "LIN-2", title: null, url: null },
          openQuestions: [],
        }),
      );
      const call = fetchMock.mock.calls.at(-1)!;
      const body = JSON.parse(call[1].body);
      titles.add(body.text);
      expect(body.text).toContain("(untitled)");
    }
    expect(titles.size).toBe(reasons.length);
  });
});
