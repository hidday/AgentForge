import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerLinearWebhook } from "../../src/linear/linearWebhook.js";
import type { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import type { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function buildApp(opts: { tryMarkProcessed?: ReturnType<typeof vi.fn> } = {}) {
  const handleLinearWebhook = vi.fn().mockResolvedValue(undefined);
  const tryMarkProcessed = opts.tryMarkProcessed ?? vi.fn().mockResolvedValue(true);

  const app = Fastify();
  registerLinearWebhook(
    app,
    { handleLinearWebhook } as unknown as OrchestratorService,
    { tryMarkProcessed } as unknown as IdempotencyRepository,
  );

  return { app, handleLinearWebhook, tryMarkProcessed };
}

describe("registerLinearWebhook", () => {
  let app: FastifyInstance;
  let handleLinearWebhook: ReturnType<typeof vi.fn>;
  let tryMarkProcessed: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    ({ app, handleLinearWebhook, tryMarkProcessed } = buildApp());
  });

  it("returns 400 when the payload fails schema validation", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { nope: true },
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Invalid webhook payload" });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("short-circuits as a duplicate when idempotency check reports already-processed", async () => {
    ({ app, handleLinearWebhook, tryMarkProcessed } = buildApp({
      tryMarkProcessed: vi.fn().mockResolvedValue(false),
    }));

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, duplicate: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("dispatches issue.created for a new Issue create event", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.created",
      issueId: "issue-1",
    });
    expect(tryMarkProcessed).toHaveBeenCalledWith("linear", "Issue:create:issue-1");
  });

  it("dispatches issue.updated for an Issue update event", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "update", type: "Issue", data: { id: "issue-2" } },
    });

    expect(res.statusCode).toBe(200);
    expect(handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.updated",
      issueId: "issue-2",
    });
  });

  it("dispatches comment.command when a comment body parses as a known command", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-1", issueId: "issue-3", body: "/approve-plan" },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(handleLinearWebhook).toHaveBeenCalledWith({
      action: "comment.command",
      issueId: "issue-3",
      command: { type: "approve-plan" },
    });
  });

  it("ignores a comment create event whose body does not parse as a command", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-2", issueId: "issue-3", body: "just chatting, no command here" },
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("ignores a Comment create event missing body/issueId", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Comment", data: { id: "comment-3" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ignored: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("returns ignored:true for an unrecognized type/action combination", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "remove", type: "Issue", data: { id: "issue-4" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ignored: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });
});
