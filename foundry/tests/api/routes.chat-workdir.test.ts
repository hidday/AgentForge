import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";

/**
 * Covers the chat route's working-directory fallback branch (src/api/routes.ts
 * ~lines 116-127), which the main routes.chat.test.ts suite never exercises
 * because its fixture run always points at a directory that exists on disk.
 */

function makeRun(workingDirectory: string) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: "Test issue",
    linearIssueTitle: "Test Issue",
    linearIssueUrl: null,
    repo: "test/repo",
    branchName: "main",
    prNumber: null,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory,
    latestArtifactVersion: 3,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

async function buildApp() {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = {
    findByRunId: vi.fn().mockResolvedValue([]),
    create: vi.fn().mockImplementation((params) => ({
      id: `artifact-${Math.random()}`,
      ...params,
      createdAt: new Date(),
    })),
  };
  const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]) };

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const mockClaudeCodeRunner = {
    chatRun: vi.fn().mockResolvedValue({ text: "Assistant reply", durationMs: 50 }),
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(
    app,
    mockOrchestrator as never,
    mockEmitter as never,
    mockProcessRunner as never,
    undefined,
    { claudeCodeRunner: mockClaudeCodeRunner as never },
  );

  await app.ready();
  return { app, mockRunRepo, mockClaudeCodeRunner };
}

describe("POST /api/runs/:id/chat — working directory fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 422 when workingDirectory does not exist and has no /.worktrees/ segment", async () => {
    const run = makeRun("/nonexistent/path/that/does/not/exist-12345");
    const { app, mockRunRepo, mockClaudeCodeRunner } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "Hello" },
    });

    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({
      error: "Working directory not found — the repository may have been removed",
    });
    expect(mockClaudeCodeRunner.chatRun).not.toHaveBeenCalled();
  });

  it("falls back to the main repo directory when the worktree path is gone but the repo root still exists", async () => {
    const repoRoot = mkdtempSync(join(tmpdir(), "routes-chat-fallback-"));
    try {
      const run = makeRun(join(repoRoot, ".worktrees", "some-stale-worktree-dir"));
      const { app, mockRunRepo, mockClaudeCodeRunner } = await buildApp();
      mockRunRepo.findById.mockResolvedValue(run);

      const res = await app.inject({
        method: "POST",
        url: "/api/runs/run-1/chat",
        payload: { message: "Hello" },
      });

      expect(res.statusCode).toBe(200);
      expect(mockClaudeCodeRunner.chatRun).toHaveBeenCalledOnce();
      const [input] = mockClaudeCodeRunner.chatRun.mock.calls[0] as [{ workingDirectory: string }];
      expect(input.workingDirectory).toBe(repoRoot);
    } finally {
      rmSync(repoRoot, { recursive: true, force: true });
    }
  });

  it("returns 422 when the worktree path is gone and the fallback repo root also does not exist", async () => {
    const run = makeRun("/nonexistent/repo-root-67890/.worktrees/some-stale-worktree-dir");
    const { app, mockRunRepo, mockClaudeCodeRunner } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "Hello" },
    });

    expect(res.statusCode).toBe(422);
    expect(mockClaudeCodeRunner.chatRun).not.toHaveBeenCalled();
  });

  it("returns 500 with a stringified error when chatRun rejects with a non-Error value", async () => {
    const run = makeRun(mkdtempSync(join(tmpdir(), "routes-chat-nonerror-")));
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(run);

    // Rebuild the app with a runner that rejects with a plain string instead of an Error.
    const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
    const mockProcessRunner = {
      getActiveProcesses: vi.fn().mockReturnValue([]),
      getProcessOutput: vi.fn().mockReturnValue(null),
    };
    const mockArtifactRepo = {
      findByRunId: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
    };
    const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]) };
    const mockOrchestrator = {
      getRunRepo: () => ({ findById: vi.fn().mockResolvedValue(run), findAll: vi.fn() }),
      getArtifactRepo: () => mockArtifactRepo,
      getEventRepo: () => mockEventRepo,
    };
    // eslint-disable-next-line prefer-promise-reject-errors
    const mockClaudeCodeRunner = { chatRun: vi.fn().mockRejectedValue("subprocess exploded") };

    const app2 = Fastify({ logger: false });
    registerApiRoutes(
      app2,
      mockOrchestrator as never,
      mockEmitter as never,
      mockProcessRunner as never,
      undefined,
      { claudeCodeRunner: mockClaudeCodeRunner as never },
    );
    await app2.ready();

    const res = await app2.inject({
      method: "POST",
      url: "/api/runs/run-1/chat",
      payload: { message: "Hello" },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Chat request failed" });
  });
});
