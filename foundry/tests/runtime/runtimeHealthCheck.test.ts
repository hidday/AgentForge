import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";
import type { AgentRuntime } from "../../src/domain/types.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function okResult(stdout: string, overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout, stderr: "", exitCode: 0, durationMs: 5, timedOut: false, ...overrides };
}

function buildConfigs() {
  return RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec", "-"], "agent");
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds configs with the expected probe shape per runtime", () => {
    const configs = buildConfigs();
    expect(configs["claude-code"]).toMatchObject({
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
      successPattern: '"loggedIn":\\s*true',
    });
    expect(configs.codex).toMatchObject({
      command: "codex",
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
    });
    expect(configs.cursor).toMatchObject({
      command: "agent",
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("returns the set of runtimes used by AGENT_STAGES", () => {
    const processRunner = { execute: vi.fn() };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    const required = check.getRequiredRuntimes();

    expect(required).toBeInstanceOf(Set);
    expect(required.size).toBeGreaterThan(0);
    for (const r of required) {
      expect(["claude-code", "codex", "cursor"]).toContain(r);
    }
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("returns undefined before runPreflight has ever run", () => {
    const processRunner = { execute: vi.fn() };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight — success path", () => {
  it("passes when every required runtime's binary and auth checks succeed", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.2.3");
      if (opts.args.includes("auth")) return okResult(JSON.stringify({ loggedIn: true }));
      if (opts.args.includes("status")) return okResult("", { exitCode: 0 });
      // codex probe (PONG stdin)
      return okResult("PONG");
    });
    const processRunner = { execute };
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), logger as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.length).toBeGreaterThan(0);
    expect(result.results.every((r) => r.binaryCheck.ok && r.authCheck.ok)).toBe(true);
    expect(check.getLastResult()).toBe(result);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("populates skippedRuntimes with runtimes not required by any stage", async () => {
    const execute = vi.fn().mockResolvedValue(okResult("ok"));
    const processRunner = { execute };
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), logger as never);

    const required = check.getRequiredRuntimes();
    const allRuntimes: AgentRuntime[] = ["claude-code", "codex", "cursor"];
    const expectedSkipped = allRuntimes.filter((r) => !required.has(r));

    // Force every probe to pass regardless of pattern so we only assert on skipped set.
    execute.mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("auth")) return okResult(JSON.stringify({ loggedIn: true }));
      return okResult("PONG");
    });

    const result = await check.runPreflight();
    expect(result.skippedRuntimes).toEqual(expectedSkipped);
  });
});

describe("RuntimeHealthCheck.runPreflight — failure paths", () => {
  it("throws PreflightError when a binary check fails (non-zero exit)", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[]; command: string }) => {
      if (opts.args.includes("--version")) {
        return okResult("", { exitCode: 127, stderr: "command not found" });
      }
      return okResult("PONG");
    });
    const processRunner = { execute };
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    expect(logger.error).toHaveBeenCalled();
    expect(check.getLastResult()?.ok).toBe(false);
  });

  it("throws PreflightError when the binary check times out", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        return okResult("", { timedOut: true });
      }
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult();
    const failed = last?.results.find((r) => !r.binaryCheck.ok);
    expect(failed?.binaryCheck.error).toContain("Timed out after");
  });

  it("skips the auth check and marks it failed when the binary check fails", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        return okResult("", { exitCode: 1, stderr: "nope" });
      }
      throw new Error("auth probe should not run when binary check fails");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const last = check.getLastResult();
    const failed = last?.results.find((r) => !r.binaryCheck.ok);
    expect(failed?.authCheck).toEqual({
      ok: false,
      durationMs: 0,
      error: "Skipped: binary check failed",
    });
  });

  it("marks binaryCheck failed when execute() rejects (e.g. ENOENT)", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        throw new Error("spawn ENOENT");
      }
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const last = check.getLastResult();
    const failed = last?.results.find((r) => !r.binaryCheck.ok);
    expect(failed?.binaryCheck.error).toBe("spawn ENOENT");
  });

  it("fails the claude-code auth check when the successPattern does not match", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult(JSON.stringify({ loggedIn: false }));
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const last = check.getLastResult();
    const claudeResult = last?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.ok).toBe(false);
    expect(claudeResult?.authCheck.error).toContain("expected pattern not found");
  });

  it("fails the auth check when it times out", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult("", { timedOut: true });
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const claudeResult = check.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.ok).toBe(false);
    expect(claudeResult?.authCheck.error).toContain("Auth probe timed out after");
  });

  // Note: "cursor" is not a required runtime for any AGENT_STAGES entry, so
  // runPreflight() never probes it. We exercise its exitCodeOnly auth-check
  // branch directly via the (otherwise-private) checkAuth method, the same
  // technique AGENT_STAGES-driven coverage can't reach any other way.
  it("fails the cursor (exitCodeOnly) auth check on non-zero exit", async () => {
    const execute = vi.fn().mockResolvedValue(okResult("", { exitCode: 1, stderr: "not logged in" }));
    const processRunner = { execute };
    const configs = buildConfigs();
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeMockLogger() as never);

    const authCheck = await (
      check as unknown as { checkAuth: (c: unknown) => Promise<{ ok: boolean; error?: string }> }
    ).checkAuth(configs.cursor);

    expect(authCheck.ok).toBe(false);
    expect(authCheck.error).toContain("Exit code 1");
  });

  it("passes the cursor (exitCodeOnly) auth check on exit code 0", async () => {
    const execute = vi.fn().mockResolvedValue(okResult("", { exitCode: 0 }));
    const processRunner = { execute };
    const configs = buildConfigs();
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeMockLogger() as never);

    const authCheck = await (
      check as unknown as { checkAuth: (c: unknown) => Promise<{ ok: boolean; error?: string }> }
    ).checkAuth(configs.cursor);

    expect(authCheck.ok).toBe(true);
  });

  it("fails the codex (PONG) auth check when exit is non-zero and no PONG present", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "codex") return okResult("garbage", { exitCode: 1, stderr: "boom" });
      return okResult(JSON.stringify({ loggedIn: true }));
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const codexResult = check.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codexResult?.authCheck.ok).toBe(false);
    expect(codexResult?.authCheck.error).toContain("Exit code 1");
  });

  it("fails the codex (PONG) auth check when exit is zero but no PONG present", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "codex") return okResult("no response here", { exitCode: 0 });
      return okResult(JSON.stringify({ loggedIn: true }));
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const codexResult = check.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codexResult?.authCheck.ok).toBe(false);
    expect(codexResult?.authCheck.error).toContain("did not return expected response");
  });

  it("passes the codex (PONG) auth check on non-zero exit if PONG is present (case-insensitive)", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "codex") return okResult("pong\n", { exitCode: 1, stderr: "warn" });
      return okResult(JSON.stringify({ loggedIn: true }));
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    const result = await check.runPreflight().catch(() => check.getLastResult()!);
    const codexResult = result.results.find((r) => r.runtime === "codex");
    expect(codexResult?.authCheck.ok).toBe(true);
  });

  it("marks authCheck failed when the auth probe execute() rejects", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") throw new Error("auth probe crashed");
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const claudeResult = check.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.ok).toBe(false);
    expect(claudeResult?.authCheck.error).toBe("auth probe crashed");
  });

  it("marks binaryCheck failed with String(err) when execute() rejects with a non-Error value", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw "boom: non-error rejection";
      }
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const failed = check.getLastResult()?.results.find((r) => !r.binaryCheck.ok);
    expect(failed?.binaryCheck.error).toBe("boom: non-error rejection");
  });

  it("marks authCheck failed with String(err) when the auth probe rejects with a non-Error value", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw "auth probe non-error rejection";
      }
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), makeMockLogger() as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }
    const claudeResult = check.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.error).toBe("auth probe non-error rejection");
  });

  it("falls back to stdout in the exitCodeOnly error message when stderr is empty", async () => {
    const execute = vi.fn().mockResolvedValue(
      okResult("stdout failure details", { exitCode: 2, stderr: "" }),
    );
    const processRunner = { execute };
    const configs = buildConfigs();
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeMockLogger() as never);

    const authCheck = await (
      check as unknown as { checkAuth: (c: unknown) => Promise<{ ok: boolean; error?: string }> }
    ).checkAuth(configs.cursor);

    expect(authCheck.ok).toBe(false);
    expect(authCheck.error).toContain("stdout failure details");
  });

  it("excludes a fully-passing runtime from the failures log when only another runtime fails", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args.includes("--version")) {
        return okResult("", { exitCode: 1, stderr: "claude binary missing" });
      }
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "codex") return okResult("PONG", { exitCode: 0 });
      return okResult(JSON.stringify({ loggedIn: true }));
    });
    const processRunner = { execute };
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), logger as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }

    // codex's binary check passed and its auth check (PONG) also passed, so
    // it must NOT appear in the failures list at all; claude-code's binary
    // check failed, so its authCheck was skipped (not actually run).
    const errorCall = logger.error.mock.calls.find((c) => c[1] === "Preflight FAILED: one or more agent runtimes are not ready");
    expect(errorCall).toBeDefined();
    const failures = (errorCall![0] as { failures: unknown[] }).failures;
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ runtime: "claude-code", binaryError: "Exit code 1: claude binary missing" });
  });

  it("includes a list of failures (runtime/command/errors) in the error log when preflight fails", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("", { exitCode: 1, stderr: "nope" });
      return okResult("PONG");
    });
    const processRunner = { execute };
    const logger = makeMockLogger();
    const check = new RuntimeHealthCheck(processRunner as never, buildConfigs(), logger as never);

    try {
      await check.runPreflight();
    } catch {
      // expected
    }

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([
          expect.objectContaining({ binaryError: expect.stringContaining("Exit code 1") }),
        ]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });
});
