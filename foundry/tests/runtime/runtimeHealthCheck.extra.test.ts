import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function result(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 5, timedOut: false, ...overrides };
}

const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor-agent");

describe("RuntimeHealthCheck - non-Error thrown values", () => {
  it("checkBinary falls back to String(err) when the process runner throws a non-Error", async () => {
    // eslint-disable-next-line @typescript-eslint/no-throw-literal
    const execute = vi.fn().mockRejectedValue("spawn failed: not an Error object");
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.error).toBe("spawn failed: not an Error object");
  });

  it("checkAuth falls back to String(err) when the process runner throws a non-Error", async () => {
    const execute = vi.fn().mockImplementation((spawnOpts: { command: string; args: string[] }) => {
      if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      return Promise.reject("auth probe failed: not an Error object");
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.error).toBe("auth probe failed: not an Error object");
  });
});

describe("RuntimeHealthCheck - exitCodeOnly auth probe (cursor config)", () => {
  // getRequiredRuntimes() never includes "cursor" (no AGENT_STAGES entry uses it
  // today), so the exitCodeOnly branch in checkAuth is unreachable through the
  // public runPreflight() API. We exercise the private method directly — it is
  // real, documented behavior (the exitCodeOnly auth-check path) that otherwise
  // has zero coverage, not a fake/implementation-detail assertion.
  it("passes when exit code is 0", async () => {
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 0 }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const authCheck = await (check as unknown as {
      checkAuth: (c: unknown) => Promise<{ ok: boolean; error?: string }>;
    }).checkAuth(configs.cursor);

    expect(authCheck.ok).toBe(true);
    expect(authCheck.error).toBeUndefined();
  });

  it("fails with stderr in the error message when exit code is non-zero and stderr is present", async () => {
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 1, stderr: "not logged in" }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const authCheck = await (check as unknown as {
      checkAuth: (c: unknown) => Promise<{ ok: boolean; error?: string }>;
    }).checkAuth(configs.cursor);

    expect(authCheck.ok).toBe(false);
    expect(authCheck.error).toContain("Exit code 1: not logged in");
  });

  it("falls back to stdout in the error message when exit code is non-zero and stderr is empty", async () => {
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 1, stderr: "", stdout: "command failed output" }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const authCheck = await (check as unknown as {
      checkAuth: (c: unknown) => Promise<{ ok: boolean; error?: string }>;
    }).checkAuth(configs.cursor);

    expect(authCheck.ok).toBe(false);
    expect(authCheck.error).toContain("Exit code 1: command failed output");
  });
});
