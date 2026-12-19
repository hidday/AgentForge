import { describe, it, expect, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerGitHubWebhook } from "../../src/github/githubWebhook.js";

function buildApp() {
  const orchestrator = {};

  const app: FastifyInstance = Fastify({ logger: false });
  registerGitHubWebhook(app, orchestrator as never);

  return { app };
}

describe("registerGitHubWebhook POST /webhooks/github", () => {
  it("returns 400 for a payload that fails schema validation", async () => {
    const { app } = buildApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { pull_request: { number: "not-a-number" } },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: "Invalid webhook payload" });
  });

  it("returns 200 for a valid payload with pull_request and repository data", async () => {
    const { app } = buildApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: {
        action: "opened",
        pull_request: { number: 42, state: "open", merged: false },
        repository: { full_name: "org/repo" },
      },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
  });

  it("returns 200 for a minimal valid payload without pull_request or repository", async () => {
    const { app } = buildApp();

    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { action: "ping" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
  });

  it("never calls the orchestrator since GitHub webhook handling is a stub", async () => {
    const orchestrator = { handleLinearWebhook: vi.fn() };
    const app: FastifyInstance = Fastify({ logger: false });
    registerGitHubWebhook(app, orchestrator as never);

    await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { action: "opened", pull_request: { number: 1, state: "open" } },
    });

    expect(orchestrator.handleLinearWebhook).not.toHaveBeenCalled();
  });
});
