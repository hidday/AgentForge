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

describe("NotificationService email text rendering gaps", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("includes plan confidence and open questions (with required markers) in the plain-text email body", async () => {
    const service = new NotificationService(
      { emailFrom: "noreply@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger(),
    );

    await service.sendHumanRequest(
      makePayload({
        planConfidence: 0.42,
        openQuestions: [
          { id: "q1", question: "Should we migrate the schema?", requiredForExecution: true },
          { id: "q2", question: "Any style preference?", requiredForExecution: false },
        ],
        context: "Some extra context",
      }),
    );

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string) as { text: string };
    expect(body.text).toContain("Plan confidence: 0.42");
    expect(body.text).toContain("Open questions:");
    expect(body.text).toContain("[required] Should we migrate the schema?");
    expect(body.text).toContain("Any style preference?");
    expect(body.text).not.toContain("[required] Any style preference?");
    expect(body.text).toContain("Context:");
    expect(body.text).toContain("Some extra context");
    expect(body.text).toContain("Linear: https://linear.app/issue/LIN-1");
  });

  it("caps the plain-text open-questions list at 5 entries", async () => {
    const service = new NotificationService(
      { emailFrom: "noreply@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger(),
    );

    const openQuestions = Array.from({ length: 8 }, (_, i) => ({
      id: `q${i}`,
      question: `Question ${i}`,
      requiredForExecution: false,
    }));

    await service.sendHumanRequest(makePayload({ openQuestions }));

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string) as { text: string };
    expect(body.text).toContain("Question 4");
    expect(body.text).not.toContain("Question 5");
  });

  it("omits the Linear line in plain text when the issue has no url", async () => {
    const service = new NotificationService(
      { emailFrom: "noreply@example.com", emailTo: "a@example.com", resendApiKey: "key" },
      makeLogger(),
    );

    await service.sendHumanRequest(
      makePayload({ linearIssue: { id: "issue-1", title: null, url: null } }),
    );

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string) as { text: string };
    expect(body.text).not.toContain("Linear:");
    expect(body.text).toContain("(untitled)");
  });
});
