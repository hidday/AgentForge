import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  NotificationService,
  type NotificationConfig,
  type NotificationPayload,
} from "../../src/notifications/notificationService.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function basePayload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    runId: "run-1",
    reason: "plan_ambiguous",
    summary: "Plan is ambiguous, needs a human call.",
    linearIssue: { id: "issue-1", identifier: "ENG-1", title: "Fix the thing", url: "https://linear.app/issue/ENG-1" },
    runState: "AWAITING_HUMAN",
    runUrl: "https://foundry.local/runs/run-1",
    ...overrides,
  };
}

function okResponse(body = "{}") {
  return {
    ok: true,
    status: 200,
    text: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function errResponse(status: number, body = "boom") {
  return {
    ok: false,
    status,
    text: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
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
    it("returns true when a slack webhook url is set", () => {
      const svc = new NotificationService(
        { emailFrom: "a@b.com", slackWebhookUrl: "https://hooks.slack.com/x" },
        makeMockLogger() as never,
      );
      expect(svc.isConfigured()).toBe(true);
    });

    it("returns true when both emailTo and resendApiKey are set", () => {
      const svc = new NotificationService(
        { emailFrom: "a@b.com", emailTo: "me@b.com", resendApiKey: "key" },
        makeMockLogger() as never,
      );
      expect(svc.isConfigured()).toBe(true);
    });

    it("returns false when emailTo is set but resendApiKey is not", () => {
      const svc = new NotificationService(
        { emailFrom: "a@b.com", emailTo: "me@b.com" },
        makeMockLogger() as never,
      );
      expect(svc.isConfigured()).toBe(false);
    });

    it("returns false when resendApiKey is set but emailTo is not", () => {
      const svc = new NotificationService(
        { emailFrom: "a@b.com", resendApiKey: "key" },
        makeMockLogger() as never,
      );
      expect(svc.isConfigured()).toBe(false);
    });

    it("returns false when nothing is configured", () => {
      const svc = new NotificationService({ emailFrom: "a@b.com" }, makeMockLogger() as never);
      expect(svc.isConfigured()).toBe(false);
    });
  });

  describe("sendHumanRequest with no channels configured", () => {
    it("attempts nothing and never calls fetch", async () => {
      const svc = new NotificationService({ emailFrom: "a@b.com" }, makeMockLogger() as never);
      const result = await svc.sendHumanRequest(basePayload());
      expect(result).toEqual({
        slack: { attempted: false, ok: false },
        email: { attempted: false, ok: false },
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("sendHumanRequest via slack", () => {
    const config: NotificationConfig = {
      emailFrom: "a@b.com",
      slackWebhookUrl: "https://hooks.slack.com/x",
    };

    it("posts to the webhook and marks ok on success", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const logger = makeMockLogger();
      const svc = new NotificationService(config, logger as never);

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.slack).toEqual({ attempted: true, ok: true });
      expect(result.email).toEqual({ attempted: false, ok: false });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("https://hooks.slack.com/x");
      expect(init.method).toBe("POST");
      expect(init.headers).toEqual({ "Content-Type": "application/json" });

      const body = JSON.parse(init.body);
      expect(body.text).toContain("ENG-1");
      expect(body.text).toContain("Fix the thing");
      expect(body.text).toContain("Plan needs review (ambiguous)");
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it("falls back to the raw linear issue id when identifier is absent", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({ linearIssue: { id: "issue-99", title: "T", url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.text).toContain("issue-99");
    });

    it("renders (untitled) when the linear issue has no title", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({ linearIssue: { id: "issue-99", identifier: "X-1", title: null, url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.text).toContain("(untitled)");
    });

    it("includes plan confidence as a formatted field when present", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(basePayload({ planConfidence: 0.5 }));
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const sectionWithFields = body.blocks.find((b: { fields?: unknown }) => b.fields);
      const text = sectionWithFields.fields.map((f: { text: string }) => f.text).join("\n");
      expect(text).toContain("*Plan confidence:*\n0.50");
    });

    it("omits the plan confidence field when absent", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(basePayload());
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const sectionWithFields = body.blocks.find((b: { fields?: unknown }) => b.fields);
      expect(sectionWithFields.fields).toHaveLength(1);
    });

    it("summarizes open questions including the required count", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({
          openQuestions: [
            { id: "q1", question: "What env?", requiredForExecution: true },
            { id: "q2", question: "Which flag?", requiredForExecution: false },
          ],
        }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const sectionWithFields = body.blocks.find((b: { fields?: unknown }) => b.fields);
      const text = sectionWithFields.fields.map((f: { text: string }) => f.text).join("\n");
      expect(text).toContain("*Open questions:*\n2 (1 required)");

      const questionsBlock = body.blocks.find(
        (b: { text?: { text: string } }) => b.text?.text?.startsWith("*Questions:*"),
      );
      expect(questionsBlock.text.text).toContain("[required] What env?");
      expect(questionsBlock.text.text).toContain("Which flag?");
      expect(questionsBlock.text.text).not.toContain("[required] Which flag?");
    });

    it("truncates open questions to the first three in the questions block", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({
          openQuestions: Array.from({ length: 5 }, (_, i) => ({
            id: `q${i}`,
            question: `Question number ${i}`,
            requiredForExecution: false,
          })),
        }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const questionsBlock = body.blocks.find(
        (b: { text?: { text: string } }) => b.text?.text?.startsWith("*Questions:*"),
      );
      const lineCount = questionsBlock.text.text.split("\n").length - 1; // minus the "*Questions:*" header line
      expect(lineCount).toBe(3);
    });

    it("omits the open-questions blocks entirely when there are none", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(basePayload({ openQuestions: [] }));
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const hasQuestionsBlock = body.blocks.some((b: { text?: { text: string } }) =>
        b.text?.text?.startsWith("*Questions:*"),
      );
      expect(hasQuestionsBlock).toBe(false);
    });

    it("includes a truncated context block when context is present", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      const longContext = "x".repeat(2000);
      await svc.sendHumanRequest(basePayload({ context: longContext }));
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const contextBlock = body.blocks.find((b: { text?: { text: string } }) =>
        b.text?.text?.startsWith("*Context:*"),
      );
      expect(contextBlock).toBeDefined();
      // "*Context:*\n" + 1499 chars + ellipsis = 1500-char truncated body
      expect(contextBlock.text.text.length).toBe("*Context:*\n".length + 1500);
      expect(contextBlock.text.text.endsWith("…")).toBe(true);
    });

    it("omits the context block when context is absent", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(basePayload());
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const hasContextBlock = body.blocks.some((b: { text?: { text: string } }) =>
        b.text?.text?.startsWith("*Context:*"),
      );
      expect(hasContextBlock).toBe(false);
    });

    it("adds an 'Open Linear issue' button only when the linear issue has a url", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(basePayload());
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const actions = body.blocks.find((b: { type: string }) => b.type === "actions");
      expect(actions.elements).toHaveLength(2);
      expect(actions.elements[1].url).toBe("https://linear.app/issue/ENG-1");
    });

    it("only shows the 'Open run' button when the linear issue has no url", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({ linearIssue: { id: "i1", identifier: "X-1", title: "T", url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      const actions = body.blocks.find((b: { type: string }) => b.type === "actions");
      expect(actions.elements).toHaveLength(1);
    });

    it("captures a network error and logs a warning without throwing", async () => {
      fetchMock.mockRejectedValue(new Error("network down"));
      const logger = makeMockLogger();
      const svc = new NotificationService(config, logger as never);

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.slack).toEqual({ attempted: true, ok: false, error: "network down" });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { runId: "run-1", error: "network down" },
        "Slack notification failed",
      );
    });

    it("stringifies a non-Error rejection reason", async () => {
      fetchMock.mockRejectedValue("some string failure");
      const svc = new NotificationService(config, makeMockLogger() as never);
      const result = await svc.sendHumanRequest(basePayload());
      expect(result.slack.error).toBe("some string failure");
    });

    it("captures a non-2xx response as a failure, including the response body", async () => {
      fetchMock.mockResolvedValue(errResponse(500, "server exploded"));
      const logger = makeMockLogger();
      const svc = new NotificationService(config, logger as never);

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.slack.ok).toBe(false);
      expect(result.slack.error).toContain("Slack webhook returned 500");
      expect(result.slack.error).toContain("server exploded");
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    it("falls back to an empty body when reading the error response body itself fails", async () => {
      const response = {
        ok: false,
        status: 503,
        text: vi.fn().mockRejectedValue(new Error("stream closed")),
      } as unknown as Response;
      fetchMock.mockResolvedValue(response);
      const svc = new NotificationService(config, makeMockLogger() as never);

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.slack.ok).toBe(false);
      expect(result.slack.error).toBe("Slack webhook returned 503: ");
    });
  });

  describe("sendHumanRequest via email", () => {
    const config: NotificationConfig = {
      emailFrom: "AgentForge <noreply@example.com>",
      emailTo: "a@example.com, b@example.com ,,",
      resendApiKey: "resend-key",
    };

    it("posts to resend with recipients split, trimmed, and empties filtered", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.email).toEqual({ attempted: true, ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe("https://api.resend.com/emails");
      expect(init.headers).toEqual({
        Authorization: "Bearer resend-key",
        "Content-Type": "application/json",
      });

      const body = JSON.parse(init.body);
      expect(body.to).toEqual(["a@example.com", "b@example.com"]);
      expect(body.from).toBe("AgentForge <noreply@example.com>");
      expect(body.subject).toContain("[AgentForge]");
      expect(body.subject).toContain("ENG-1");
      expect(typeof body.html).toBe("string");
      expect(typeof body.text).toBe("string");
    });

    it("renders html with escaped content, confidence line, context, and questions", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({
          planConfidence: 0.9,
          context: "a".repeat(2100),
          summary: "<script>alert(1)</script>",
          openQuestions: [
            { id: "q1", question: "Use <b>bold</b>?", requiredForExecution: true },
          ],
        }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.html).toContain("Plan confidence:</strong> 0.90");
      expect(body.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
      expect(body.html).not.toContain("<script>alert(1)</script>");
      expect(body.html).toContain("[required]</strong> Use &lt;b&gt;bold&lt;/b&gt;?");
      // context truncated to 2000 chars + ellipsis
      expect(body.html).toContain("a".repeat(1999) + "…");
      expect(body.html).toContain('<a href="https://linear.app/issue/ENG-1">Open Linear issue</a>');
    });

    it("renders html without optional sections when they are absent", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({ linearIssue: { id: "i1", identifier: "X-1", title: "T", url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.html).not.toContain("Plan confidence:");
      expect(body.html).not.toContain("Open questions:");
      expect(body.html).not.toContain("Open Linear issue");
    });

    it("renders plain text with confidence, context, and open questions", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({
          planConfidence: 0.42,
          context: "some context",
          openQuestions: [{ id: "q1", question: "Really?", requiredForExecution: true }],
        }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.text).toContain("Plan confidence: 0.42");
      expect(body.text).toContain("Context:\nsome context");
      expect(body.text).toContain("- [required] Really?");
      expect(body.text).toContain("Linear: https://linear.app/issue/ENG-1");
    });

    it("renders plain text without the Linear line when the issue has no url", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({ linearIssue: { id: "i1", identifier: "X-1", title: "T", url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.text).not.toContain("Linear:");
    });

    it("captures a non-2xx resend response as a failure", async () => {
      fetchMock.mockResolvedValue(errResponse(422, "invalid recipient"));
      const logger = makeMockLogger();
      const svc = new NotificationService(config, logger as never);

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.email.ok).toBe(false);
      expect(result.email.error).toContain("Resend returned 422");
      expect(result.email.error).toContain("invalid recipient");
      expect(logger.warn).toHaveBeenCalledWith(
        { runId: "run-1", error: result.email.error },
        "Email notification failed",
      );
    });

    it("captures a rejected fetch promise as a failure", async () => {
      fetchMock.mockRejectedValue(new Error("dns failure"));
      const svc = new NotificationService(config, makeMockLogger() as never);
      const result = await svc.sendHumanRequest(basePayload());
      expect(result.email).toEqual({ attempted: true, ok: false, error: "dns failure" });
    });

    it("stringifies a non-Error rejection reason for the email channel", async () => {
      fetchMock.mockRejectedValue({ not: "an error" });
      const svc = new NotificationService(config, makeMockLogger() as never);
      const result = await svc.sendHumanRequest(basePayload());
      expect(result.email.error).toBe("[object Object]");
    });

    it("falls back to the raw id and (untitled) in the subject, html, and text when identifier/title are absent", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({ linearIssue: { id: "issue-raw-id", title: null, url: null } }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.subject).toContain("issue-raw-id");
      expect(body.subject).toContain("(untitled)");
      expect(body.html).toContain("issue-raw-id");
      expect(body.html).toContain("(untitled)");
      expect(body.text).toContain("issue-raw-id: (untitled)");
    });

    it("renders both required and non-required open questions distinctly in html and text", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(
        basePayload({
          openQuestions: [
            { id: "q1", question: "Required one?", requiredForExecution: true },
            { id: "q2", question: "Optional one?", requiredForExecution: false },
          ],
        }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.html).toContain("<strong>[required]</strong> Required one?");
      expect(body.html).toContain("<li>Optional one?</li>");
      expect(body.text).toContain("- [required] Required one?");
      expect(body.text).toContain("- Optional one?");
    });
  });

  describe("sendHumanRequest with both channels configured", () => {
    it("attempts and awaits slack and email concurrently", async () => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(
        {
          emailFrom: "a@b.com",
          emailTo: "me@b.com",
          resendApiKey: "key",
          slackWebhookUrl: "https://hooks.slack.com/x",
        },
        makeMockLogger() as never,
      );

      const result = await svc.sendHumanRequest(basePayload());

      expect(result.slack).toEqual({ attempted: true, ok: true });
      expect(result.email).toEqual({ attempted: true, ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe("reasonLabel coverage across all reasons", () => {
    const config: NotificationConfig = {
      emailFrom: "a@b.com",
      slackWebhookUrl: "https://hooks.slack.com/x",
    };
    const cases: [NotificationPayload["reason"], string][] = [
      ["plan_ambiguous", "Plan needs review (ambiguous)"],
      ["plan_low_confidence", "Plan needs review (low confidence)"],
      ["impl_rejected", "Implementation needs review (rejected by agent)"],
      ["impl_uncertain", "Implementation needs review (uncertain)"],
      ["other", "Human intervention requested"],
    ];

    it.each(cases)("renders the label for reason '%s'", async (reason, label) => {
      fetchMock.mockResolvedValue(okResponse());
      const svc = new NotificationService(config, makeMockLogger() as never);
      await svc.sendHumanRequest(basePayload({ reason }));
      const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
      expect(body.text).toContain(label);
    });
  });
});
