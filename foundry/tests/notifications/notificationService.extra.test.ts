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
    summary: "The plan is ambiguous about the auth strategy.",
    linearIssue: { id: "LIN-1", identifier: "LIN-1", title: "Add auth", url: "https://linear.app/x" },
    runState: "AwaitingPlanApproval",
    runUrl: "http://localhost:5173/runs/run-1",
    ...overrides,
  };
}

describe("NotificationService.sendHumanRequest — slack context block", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it("includes a truncated Context block in the slack payload when payload.context is set", async () => {
    const config: NotificationConfig = {
      emailFrom: "bot@acme.com",
      slackWebhookUrl: "https://hooks.slack.com/services/x",
    };
    const service = new NotificationService(config, makeLogger() as never);

    await service.sendHumanRequest(
      makePayload({ context: "The ambiguity is around which auth provider to use." }),
    );

    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    const blocksText = JSON.stringify(body.blocks);
    expect(blocksText).toContain("*Context:*");
    expect(blocksText).toContain("The ambiguity is around which auth provider to use.");
  });

  it("omits the Context block entirely when payload.context is not set", async () => {
    const config: NotificationConfig = {
      emailFrom: "bot@acme.com",
      slackWebhookUrl: "https://hooks.slack.com/services/x",
    };
    const service = new NotificationService(config, makeLogger() as never);

    await service.sendHumanRequest(makePayload());

    const body = JSON.parse((global.fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    const blocksText = JSON.stringify(body.blocks);
    expect(blocksText).not.toContain("*Context:*");
  });
});
