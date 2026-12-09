import { describe, it, expect } from "vitest";
import Fastify from "fastify";
import { registerGitHubWebhook } from "../../src/github/githubWebhook.js";

function buildApp() {
  const app = Fastify({ logger: false });
  registerGitHubWebhook(app, {} as never);
  return app;
}

describe("registerGitHubWebhook", () => {
  it("returns 400 for a payload missing the required 'action' field", async () => {
    const app = buildApp();
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { repository: { full_name: "acme/repo" } },
    });
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body)).toEqual({ error: "Invalid webhook payload" });
  });

  it("returns 200 ok for a minimally valid payload (action only)", async () => {
    const app = buildApp();
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: { action: "opened" },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
  });

  it("returns 200 ok for a full pull_request payload", async () => {
    const app = buildApp();
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: {
        action: "closed",
        pull_request: { number: 7, state: "closed", merged: true },
        repository: { full_name: "acme/repo" },
      },
    });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ ok: true });
  });

  it("rejects a pull_request object missing required subfields", async () => {
    const app = buildApp();
    await app.ready();
    const response = await app.inject({
      method: "POST",
      url: "/webhooks/github",
      payload: {
        action: "opened",
        pull_request: { state: "open" }, // missing required `number`
      },
    });
    expect(response.statusCode).toBe(400);
  });
});
