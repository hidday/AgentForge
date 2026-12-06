import { describe, it, expect, vi } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";

/**
 * Additional coverage for POST /api/runs/:id/actions/answer-questions:
 * the catch block's fallthrough branch, reached only when the orchestrator
 * throws something that is neither a PolicyError nor a ValidationError
 * (src/api/routes.ts ~lines 430-437). The main answer-questions.route.test.ts
 * suite only exercises the PolicyError and ValidationError branches.
 */
async function buildApp() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn() };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    answerQuestions: vi.fn(),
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

describe("POST /api/runs/:id/actions/answer-questions — fallthrough error branch", () => {
  it("returns 400 with the message when orchestrator throws a plain Error (neither Policy nor Validation)", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.answerQuestions.mockRejectedValue(new Error("unexpected database failure"));

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "unexpected database failure" });
  });

  it("returns 400 with a stringified message when orchestrator rejects with a non-Error value", async () => {
    const { app, mockOrchestrator } = await buildApp();
    // eslint-disable-next-line prefer-promise-reject-errors
    mockOrchestrator.answerQuestions.mockRejectedValue("totally non-Error rejection");

    const response = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/answer-questions",
      payload: { answers: [{ questionId: "q1", answer: "yes" }] },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "totally non-Error rejection" });
  });
});
