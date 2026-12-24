import { describe, it, expect, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { registerGitHubWebhook } from "../../src/github/githubWebhook.js";

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify();
  registerGitHubWebhook(app, {} as never);
  await app.ready();
  return app;
}

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe("POST /webhooks/github", () => {
  it("returns 200 ok for a well-formed payload", async () => {
    app = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { action: "opened", pull_request: { number: 1, state: "open" } },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("returns 200 ok for a minimal payload with only the required 'action' field", async () => {
    app = await buildApp();

    const res = await app.inject({ method: "POST", url: "/webhooks/github", payload: { action: "closed" } });

    expect(res.statusCode).toBe(200);
  });

  it("returns 400 when the payload is missing the required 'action' field", async () => {
    app = await buildApp();

    const res = await app.inject({ method: "POST", url: "/webhooks/github", payload: { foo: "bar" } });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "Invalid webhook payload" });
  });

  it("returns 400 when nested fields have the wrong type", async () => {
    app = await buildApp();

    const res = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { action: "opened", pull_request: { number: "not-a-number", state: "open" } },
    });

    expect(res.statusCode).toBe(400);
  });
});
