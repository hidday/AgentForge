import { describe, it, expect, vi } from "vitest";

// `cursor` is not used by any stage in the real AGENT_STAGES map today, so
// RuntimeHealthCheck's exitCodeOnly auth-check branch (used only by the cursor
// config) is unreachable through the public API as currently wired up.
// We mock the domain stage map to additionally require "cursor" so this
// still-live branch of checkAuth gets exercised against real behavior.
vi.mock("../../src/domain/types.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/domain/types.js")>();
  return {
    ...actual,
    AGENT_STAGES: {
      ...actual.AGENT_STAGES,
      cursorStage: { runtime: "cursor" as const, name: "cursor-stage" },
    },
  };
});

import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function okResult(stdout: string, overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout, stderr: "", exitCode: 0, durationMs: 10, timedOut: false, ...overrides };
}

describe("RuntimeHealthCheck auth check: exitCodeOnly (cursor)", () => {
  const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");

  it("passes on exit code 0 regardless of output content", async () => {
    const processRunner = { execute: vi.fn() };
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      if (opts.command === "codex") return okResult("PONG");
      return okResult("irrelevant output", { exitCode: 0 });
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();
    const cursor = result.results.find((r) => r.runtime === "cursor")!;
    expect(cursor.authCheck.ok).toBe(true);
  });

  it("fails on a non-zero exit code, reporting stderr in the error", async () => {
    const processRunner = { execute: vi.fn() };
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      if (opts.command === "codex") return okResult("PONG");
      return { stdout: "", stderr: "not logged in", exitCode: 1, durationMs: 5, timedOut: false };
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const cursor = last.results.find((r) => r.runtime === "cursor")!;
    expect(cursor.authCheck.ok).toBe(false);
    expect(cursor.authCheck.error).toContain("Exit code 1");
    expect(cursor.authCheck.error).toContain("not logged in");
  });

  it("falls back to stdout in the error message when stderr is empty", async () => {
    const processRunner = { execute: vi.fn() };
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      if (opts.command === "codex") return okResult("PONG");
      return { stdout: "stdout failure detail", stderr: "", exitCode: 1, durationMs: 5, timedOut: false };
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const cursor = last.results.find((r) => r.runtime === "cursor")!;
    expect(cursor.authCheck.error).toContain("stdout failure detail");
  });
});
