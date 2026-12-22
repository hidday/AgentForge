import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { registerLinearWebhook } from "../../src/linear/linearWebhook.js";
import type { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import type { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function buildDeps() {
  const orchestrator = {
    handleLinearWebhook: vi.fn().mockResolvedValue(undefined),
  };
  const idempotencyRepo = {
    tryMarkProcessed: vi.fn().mockResolvedValue(true),
  };
  return { orchestrator, idempotencyRepo };
}

async function buildApp(deps: ReturnType<typeof buildDeps>) {
  const app = Fastify({ logger: false });
  registerLinearWebhook(
    app,
    deps.orchestrator as unknown as OrchestratorService,
    deps.idempotencyRepo as unknown as IdempotencyRepository,
  );
  await app.ready();
  return app;
}

describe("POST /webhooks/linear", () => {
  it("returns 400 for a payload missing required fields", async () => {
    const deps = buildDeps();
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

  it("returns 200 { ok: true, duplicate: true } and skips handling when already processed", async () => {
    const deps = buildDeps();
    deps.idempotencyRepo.tryMarkProcessed.mockResolvedValue(false);
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, duplicate: true });
    expect(deps.orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
    expect(deps.idempotencyRepo.tryMarkProcessed).toHaveBeenCalledWith(
      "linear",
      "Issue:create:issue-1",
    );
  });

  it("handles Issue create by calling handleLinearWebhook with issue.created", async () => {
    const deps = buildDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "create", type: "Issue", data: { id: "issue-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(deps.orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.created",
      issueId: "issue-1",
    });
  });

  it("handles Issue update by calling handleLinearWebhook with issue.updated", async () => {
    const deps = buildDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: { action: "update", type: "Issue", data: { id: "issue-1" } },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(deps.orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "issue.updated",
      issueId: "issue-1",
    });
  });

  it("parses a recognized slash command on Comment create and forwards it", async () => {
    const deps = buildDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-1", issueId: "issue-1", body: "/approve-plan" },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(deps.orchestrator.handleLinearWebhook).toHaveBeenCalledWith({
      action: "comment.command",
      issueId: "issue-1",
      command: { type: "approve-plan" },
    });
  });

  it("does not forward a Comment create whose body is not a recognized command", async () => {
    const deps = buildDeps();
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

  it("falls through to the ignored branch for a Comment create missing body or issueId", async () => {
    const deps = buildDeps();
    const app = await buildApp(deps);

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/linear",
      payload: {
        action: "create",
        type: "Comment",
        data: { id: "comment-1" },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, ignored: true });
    expect(deps.orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });

  it("returns { ok: true, ignored: true } for an unhandled type/action combination", async () => {
    const deps = buildDeps();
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
