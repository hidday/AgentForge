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

// Build configs where the required "claude-code" runtime uses exitCodeOnly
// (normally only "cursor" does, but cursor is never a required runtime per
// AGENT_STAGES, so runPreflight() never exercises that branch otherwise).
const baseConfigs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor-agent");
const exitCodeOnlyConfigs = {
  ...baseConfigs,
  "claude-code": {
    ...baseConfigs["claude-code"],
    successPattern: undefined,
    exitCodeOnly: true,
  },
};

function dispatchByArgs(claudeAuthExitCode: number, codexAuth: ProcessResult = result({ stdout: "PONG" })) {
  return vi.fn().mockImplementation((spawnOpts: { command: string; args: string[] }) => {
    if (spawnOpts.command === "claude") {
      if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
      return Promise.resolve(result({ exitCode: claudeAuthExitCode, stderr: claudeAuthExitCode === 0 ? "" : "auth failed" }));
    }
    if (spawnOpts.command === "codex") {
      if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
      return Promise.resolve(codexAuth);
    }
    throw new Error(`unexpected command: ${spawnOpts.command}`);
  });
}

describe("RuntimeHealthCheck.runPreflight() — exitCodeOnly auth check variant", () => {
  it("passes when the auth probe exits 0, with no pattern matching required", async () => {
    const execute = dispatchByArgs(0);
    const check = new RuntimeHealthCheck({ execute } as never, exitCodeOnlyConfigs as never, makeLogger() as never);

    const preflight = await check.runPreflight();
    const claude = preflight.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(true);
  });

  it("fails with the exit code and truncated stderr/stdout when the auth probe exits non-zero", async () => {
    const execute = dispatchByArgs(1);
    const check = new RuntimeHealthCheck({ execute } as never, exitCodeOnlyConfigs as never, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("Exit code 1");
    expect(claude.authCheck.error).toContain("auth failed");
  });
});
