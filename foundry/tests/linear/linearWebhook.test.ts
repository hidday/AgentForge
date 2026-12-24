import { describe, it, expect, vi, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerLinearWebhook } from "../../src/linear/linearWebhook.js";

function makeOrchestrator() {
  return { handleLinearWebhook: vi.fn().mockResolvedValue(undefined) };
}

function makeIdempotencyRepo(isNew = true) {
  return { tryMarkProcessed: vi.fn().mockResolvedValue(isNew) };
}

async function buildApp(
  orchestrator: ReturnType<typeof makeOrchestrator>,
  idempotencyRepo: ReturnType<typeof makeIdempotencyRepo>,
): Promise<FastifyInstance> {
  const app = Fastify();
  registerLinearWebhook(app, orchestrator as never, idempotencyRepo as never);
  await app.ready();
  return app;
}

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("POST /webhooks/linear", () => {
  it("returns 400 for a payload that fails schema validation", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    const res = await app.inject({ method: "POST", url: "/webhooks/linear", payload: { action: "create" } });

    expect(res.statusCode).toBe(400);
    expect(orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("short-circuits with duplicate:true when the idempotency check reports a duplicate", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo(false));

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "i1" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, duplicate: true });
    expect(orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("dispatches issue.created for a new Issue/create event", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "i1" } },
    });

    expect(res.statusCode).toBe(200);
    expect(orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.created",
      issueId: "i1",
    });
  });

  it("dispatches issue.updated for an Issue/update event", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "update", type: "Issue", data: { id: "i1" } },
    });

    expect(orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.updated",
      issueId: "i1",
    });
  });

  it("dispatches comment.command when a Comment/create event contains a recognized slash command", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Comment", data: { id: "c1", issueId: "i1", body: "/approve-plan" } },
    });

    expect(res.statusCode).toBe(200);
    expect(orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "comment.command",
      issueId: "i1",
      command: { type: "approve-plan" },
    });
  });

  it("does not dispatch for a Comment/create event whose body has no recognized command", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Comment", data: { id: "c1", issueId: "i1", body: "just chatting" } },
    });

    expect(res.statusCode).toBe(200);
    expect(orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("ignores a Comment/create event with no body or no issueId", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Comment", data: { id: "c1" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ignored: true });
    expect(orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("returns ignored:true for an event type/action combination that isn't handled", async () => {
    const orchestrator = makeOrchestrator();
    app = await buildApp(orchestrator, makeIdempotencyRepo());

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "remove", type: "Issue", data: { id: "i1" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, ignored: true });
    expect(orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });
});
