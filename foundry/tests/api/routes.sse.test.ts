import { describe, it, expect, vi, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import http from "node:http";
import { registerApiRoutes } from "../../src/api/routes.js";
import type { DashboardEvent } from "../../src/api/runEventEmitter.js";

async function buildApp() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn().mockResolvedValue([]) };
  const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]) };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };

  type DashboardHandler = (event: DashboardEvent) => void;
  const listeners = new Set<DashboardHandler>();
  const mockEmitter = {
    on: vi.fn((_name: string, handler: DashboardHandler) => {
      listeners.add(handler);
    }),
    off: vi.fn((_name: string, handler: DashboardHandler) => {
      listeners.delete(handler);
    }),
    broadcast: (event: DashboardEvent) => {
      for (const handler of listeners) handler(event);
    },
  };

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

  return { app, mockEmitter };
}

function waitUntil(check: () => boolean, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const interval = setInterval(() => {
      if (check()) {
        clearInterval(interval);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(interval);
        reject(new Error("waitUntil timed out"));
      }
    }, 10);
  });
}

describe("GET /api/events/stream", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  it("opens an SSE stream, forwards emitted events, and cleans up on disconnect", async () => {
    const built = await buildApp();
    app = built.app;
    const { mockEmitter } = built;

    await app.listen({ port: 0, host: "127.0.0.1" });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 0;

    let statusCode: number | undefined;
    let contentType: string | undefined;
    const chunks: string[] = [];

    const req = http.get(
      { host: "127.0.0.1", port, path: "/api/events/stream" },
      (res) => {
        statusCode = res.statusCode;
        contentType = res.headers["content-type"];
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk.toString());
        });
      },
    );
    req.on("error", () => {
      // Expected once we destroy the request below to end the test.
    });

    await waitUntil(() => chunks.length > 0);

    expect(statusCode).toBe(200);
    expect(contentType).toContain("text/event-stream");
    expect(chunks[0]).toBe(":\n\n");
    expect(mockEmitter.on).toHaveBeenCalledWith("dashboard", expect.any(Function));

    mockEmitter.broadcast({
      type: "run:state-changed",
      runId: "run-1",
      from: "Todo",
      to: "Planning",
      timestamp: "2024-01-01T00:00:00.000Z",
    });

    await waitUntil(() => chunks.join("").includes("run:state-changed"));
    const streamed = chunks.join("");
    expect(streamed).toContain(
      `data: ${JSON.stringify({
        type: "run:state-changed",
        runId: "run-1",
        from: "Todo",
        to: "Planning",
        timestamp: "2024-01-01T00:00:00.000Z",
      })}\n\n`,
    );

    req.destroy();

    await waitUntil(() => mockEmitter.off.mock.calls.length > 0);
    expect(mockEmitter.off).toHaveBeenCalledWith("dashboard", expect.any(Function));
  });
});
