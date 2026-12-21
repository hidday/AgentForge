import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerLinearWebhook } from "../../src/linear/linearWebhook.js";

function buildMocks(markProcessedResult = true) {
  const handleLinearWebhook = vi.fn().mockResolvedValue(undefined);
  const mockOrchestrator = { handleLinearWebhook };
  const tryMarkProcessed = vi.fn().mockResolvedValue(markProcessedResult);
  const mockIdempotencyRepo = { tryMarkProcessed };
  return { mockOrchestrator, mockIdempotencyRepo, handleLinearWebhook, tryMarkProcessed };
}

async function buildApp(markProcessedResult = true) {
  const mocks = buildMocks(markProcessedResult);
  const app = Fastify({ logger: false });
  registerLinearWebhook(app, mocks.mockOrchestrator as never, mocks.mockIdempotencyRepo as never);
  await app.ready();
  return { app, ...mocks };
}

describe("POST /webhooks/linear", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 400 when the payload is missing required fields", async () => {
    const { app } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create" },
    });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: "Invalid webhook payload" });
  });

  it("returns 400 when data.id is missing", async () => {
    const { app } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { title: "no id" } },
    });
    expect(response.statusCode).toBe(400);
  });

  it("returns duplicate=true without calling the orchestrator when already processed", async () => {
    const { app, handleLinearWebhook, tryMarkProcessed } = await buildApp(false);
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1" } },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, duplicate: true });
    expect(tryMarkProcessed).toHaveBeenCalledWith("linear", "Issue:create:issue-1");
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("dispatches issue.created for a new Issue create event", async () => {
    const { app, handleLinearWebhook } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1", title: "New issue" } },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
    expect(handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.created",
      issueId: "issue-1",
    });
  });

  it("dispatches issue.updated for an Issue update event", async () => {
    const { app, handleLinearWebhook } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "update", type: "Issue", data: { id: "issue-2" } },
    });
    expect(response.statusCode).toBe(200);
    expect(handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.updated",
      issueId: "issue-2",
    });
  });

  it("parses and dispatches a recognized slash command from a new comment", async () => {
    const { app, handleLinearWebhook } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-1", issueId: "issue-3", body: "/approve-plan" },
      },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
    expect(handleLinearWebhook).toHaveBeenCalledWith({
      action: "comment.command",
      issueId: "issue-3",
      command: { type: "approve-plan" },
    });
  });

  it("ignores a plain-text comment with no slash command (does not dispatch)", async () => {
    const { app, handleLinearWebhook } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-2", issueId: "issue-3", body: "Just a regular comment, no command" },
      },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("does not dispatch a comment-create event missing body or issueId", async () => {
    const { app, handleLinearWebhook } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-3" },
      },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, ignored: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("returns ignored=true for an unhandled type/action combination", async () => {
    const { app, handleLinearWebhook } = await buildApp();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "remove", type: "Issue", data: { id: "issue-4" } },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true, ignored: true });
    expect(handleLinearWebhook).not.toHaveBeenCalled();
  });
});
