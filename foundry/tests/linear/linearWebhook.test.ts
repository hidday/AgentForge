import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerLinearWebhook } from "../../src/linear/linearWebhook.js";

function buildDeps() {
  const orchestrator = { handleLinearWebhook: vi.fn().mockResolvedValue(undefined) };
  const idempotencyRepo = { tryMarkProcessed: vi.fn().mockResolvedValue(true) };
  return { orchestrator, idempotencyRepo };
}

async function buildApp(deps: ReturnType<typeof buildDeps>) {
  const app = Fastify();
  registerLinearWebhook(app, deps.orchestrator as never, deps.idempotencyRepo as never);
  await app.ready();
  return app;
}

describe("registerLinearWebhook", () => {
  let deps: ReturnType<typeof buildDeps>;

  beforeEach(() => {
    deps = buildDeps();
  });

  it("returns 400 for an invalid payload", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Invalid webhook payload" });
    expect(deps.idempotencyRepo.tryMarkProcessed).not.toHaveBeenCalled();
  });

  it("returns duplicate=true and skips processing when the event was already seen", async () => {
    deps.idempotencyRepo.tryMarkProcessed.mockResolvedValue(false);
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "evt-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, duplicate: true });
    expect(deps.orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("dispatches issue.created for a new Issue create event", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(deps.orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.created",
      issueId: "issue-1",
    });
  });

  it("dispatches issue.updated for an Issue update event", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "update", type: "Issue", data: { id: "issue-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(deps.orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.updated",
      issueId: "issue-1",
    });
  });

  it("parses and dispatches a recognized command from a new comment", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-1", issueId: "issue-1", body: "/approve" },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(deps.orchestrator.handleLinearWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ action: "comment.command", issueId: "issue-1" }),
    );
  });

  it("does not dispatch when a comment body has no recognized command", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-1", issueId: "issue-1", body: "just a regular comment" },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(deps.orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("ignores a comment create event missing body or issueId", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Comment", data: { id: "comment-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, ignored: true });
    expect(deps.orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("returns ignored=true for an unrecognized type/action combination", async () => {
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "remove", type: "Issue", data: { id: "issue-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, ignored: true });
    expect(deps.orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });
});
