import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";

/**
 * Additional coverage for POST /api/runs/:id/actions/reject-plan: the
 * `String(err)` side of the catch block's ternary, which the main
 * reject-plan.route.test.ts suite never triggers (it only rejects with
 * actual Error instances).
 */
async function buildApp() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn() };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    rejectPlan: vi.fn(),
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
  );

  await app.ready();
  return { app, mockOrchestrator };
}

describe("POST /api/runs/:id/actions/reject-plan — non-Error rejection", () => {
  it("returns 400 with a stringified message when orchestrator.rejectPlan rejects with a non-Error value", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.rejectPlan.mockRejectedValue("plain string rejection");

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/reject-plan",
      payload: { context: "Some feedback" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "plain string rejection" });
  });
});
