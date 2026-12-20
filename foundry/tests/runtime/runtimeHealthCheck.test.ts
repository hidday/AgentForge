import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function okResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: false, ...overrides };
}

function buildConfigs() {
  return RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec", "-"], "agent");
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds distinct probe strategies per runtime", () => {
    const configs = buildConfigs();
    expect(configs["claude-code"].successPattern).toMatch(/loggedIn/);
    expect(configs.codex.probeStdin).toBe("Respond with exactly: PONG");
    expect(configs.cursor.exitCodeOnly).toBe(true);
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("derives the required runtime set from AGENT_STAGES", () => {
    const execute = vi.fn();
    const check = new RuntimeHealthCheck(
      { execute } as never,
      buildConfigs(),
      makeMockLogger() as never,
    );
    const required = check.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("returns undefined before any preflight has run", () => {
    const check = new RuntimeHealthCheck(
      { execute: vi.fn() } as never,
      buildConfigs(),
      makeMockLogger() as never,
    );
    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  it("passes and caches the result when every required runtime's binary and auth checks succeed", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      if (opts.args.includes("status")) {
        if (opts.args.includes("auth")) return okResult({ stdout: '{"loggedIn": true}' });
        return okResult();
      }
      return okResult({ stdout: "PONG" });
    });
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck({ execute } as never, buildConfigs(), logger as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.results.every((r) => r.binaryCheck.ok && r.authCheck.ok)).toBe(true);
    expect(check.getLastResult()).toBe(result);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("throws PreflightError and logs failures when a runtime is not ready", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "codex") return okResult({ exitCode: 1, stderr: "not authenticated" });
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      if (opts.args.includes("auth")) return okResult({ stdout: '{"loggedIn": true}' });
      return okResult({ stdout: "PONG" });
    });
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck({ execute } as never, buildConfigs(), logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([expect.objectContaining({ runtime: "codex" })]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });
});

describe("RuntimeHealthCheck binary check (via runPreflight with only claude-code probed)", () => {
  function buildClaudeOnlyCheck(execute: ReturnType<typeof vi.fn>) {
    const check = new RuntimeHealthCheck({ execute } as never, buildConfigs(), makeMockLogger() as never);
    vi.spyOn(check, "getRequiredRuntimes").mockReturnValue(new Set(["claude-code"]));
    return check;
  }

  it("marks binary check failed on a nonzero exit code and skips the auth check", async () => {
    const execute = vi.fn().mockResolvedValue(okResult({ exitCode: 127, stderr: "not found" }));
    const check = buildClaudeOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);

    const probe = result.results[0]!;
    expect(probe.binaryCheck.ok).toBe(false);
    expect(probe.binaryCheck.error).toContain("Exit code 127");
    expect(probe.authCheck.ok).toBe(false);
    expect(probe.authCheck.error).toContain("Skipped: binary check failed");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("marks binary check failed when the version probe times out", async () => {
    const execute = vi.fn().mockResolvedValue(okResult({ timedOut: true }));
    const check = buildClaudeOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);

    expect(result.results[0]!.binaryCheck.error).toContain("Timed out after");
  });

  it("marks binary check failed when execute rejects", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("ENOENT: spawn failed"));
    const check = buildClaudeOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);

    expect(result.results[0]!.binaryCheck.ok).toBe(false);
    expect(result.results[0]!.binaryCheck.error).toBe("ENOENT: spawn failed");
  });

  it("captures the first line of stdout (truncated to 100 chars) as the version", async () => {
    const execute = vi.fn().mockResolvedValue(okResult({ stdout: "1.2.3\nextra ignored line" }));
    const check = buildClaudeOnlyCheck(execute);
    vi.spyOn(check as never, "checkAuth" as never).mockResolvedValue({ ok: true, durationMs: 1 } as never);

    await check.runPreflight();
    expect(check.getLastResult()!.results[0]!.binaryCheck.version).toBe("1.2.3");
  });
});

describe("RuntimeHealthCheck auth check pattern matching", () => {
  function buildClaudeOnlyCheck(execute: ReturnType<typeof vi.fn>) {
    const check = new RuntimeHealthCheck({ execute } as never, buildConfigs(), makeMockLogger() as never);
    vi.spyOn(check, "getRequiredRuntimes").mockReturnValue(new Set(["claude-code"]));
    return check;
  }

  it("fails auth when the success pattern is not found in the output", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ stdout: '{"loggedIn": false}' });
    });
    const check = buildClaudeOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);

    expect(result.results[0]!.authCheck.ok).toBe(false);
    expect(result.results[0]!.authCheck.error).toContain("expected pattern not found");
  });

  it("times out the auth probe distinctly from the binary probe", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ timedOut: true });
    });
    const check = buildClaudeOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);

    expect(result.results[0]!.authCheck.error).toContain("Auth probe timed out after");
  });

  it("fails auth when execute rejects", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      throw new Error("connection refused");
    });
    const check = buildClaudeOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);

    expect(result.results[0]!.authCheck.error).toBe("connection refused");
  });
});

describe("RuntimeHealthCheck auth check exitCodeOnly (cursor)", () => {
  function buildCursorOnlyCheck(execute: ReturnType<typeof vi.fn>) {
    const check = new RuntimeHealthCheck({ execute } as never, buildConfigs(), makeMockLogger() as never);
    vi.spyOn(check, "getRequiredRuntimes").mockReturnValue(new Set(["cursor"]));
    return check;
  }

  it("passes when the exit code is 0, regardless of output content", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ stdout: "", exitCode: 0 });
    });
    const check = buildCursorOnlyCheck(execute);

    const result = await check.runPreflight();
    expect(result.results[0]!.authCheck.ok).toBe(true);
  });

  it("fails when the exit code is nonzero, preferring stderr in the error message", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ exitCode: 1, stderr: "not logged in" });
    });
    const check = buildCursorOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);
    expect(result.results[0]!.authCheck.error).toContain("not logged in");
  });

  it("falls back to stdout in the error message when stderr is empty", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ exitCode: 1, stderr: "", stdout: "denied" });
    });
    const check = buildCursorOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);
    expect(result.results[0]!.authCheck.error).toContain("denied");
  });
});

describe("RuntimeHealthCheck auth check PONG fallback (codex)", () => {
  function buildCodexOnlyCheck(execute: ReturnType<typeof vi.fn>) {
    const check = new RuntimeHealthCheck({ execute } as never, buildConfigs(), makeMockLogger() as never);
    vi.spyOn(check, "getRequiredRuntimes").mockReturnValue(new Set(["codex"]));
    return check;
  }

  it("passes when the output contains PONG even if exit code is nonzero", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ exitCode: 1, stdout: "pong" });
    });
    const check = buildCodexOnlyCheck(execute);

    const result = await check.runPreflight();
    expect(result.results[0]!.authCheck.ok).toBe(true);
  });

  it("fails with the exit code message when there is no PONG and exit code is nonzero", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ exitCode: 1, stderr: "boom" });
    });
    const check = buildCodexOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);
    expect(result.results[0]!.authCheck.error).toContain("Exit code 1");
  });

  it("fails with a distinct message when exit code is 0 but there is no PONG", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult({ stdout: "1.0.0" });
      return okResult({ exitCode: 0, stdout: "unexpected output" });
    });
    const check = buildCodexOnlyCheck(execute);

    const result = await check.runPreflight().catch((e: PreflightError) => e.result);
    expect(result.results[0]!.authCheck.error).toContain("did not return expected response");
  });
});
