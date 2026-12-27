import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck, type RuntimeProbeResult } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import { AgentTimeoutError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeMockProcessRunner() {
  return { execute: vi.fn() };
}

function ok(stdout = "", stderr = "", extra: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout, stderr, exitCode: 0, durationMs: 10, timedOut: false, ...extra };
}

function fail(exitCode = 1, stdout = "", stderr = "boom", extra: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout, stderr, exitCode, durationMs: 10, timedOut: false, ...extra };
}

const claudeConfig = {
  command: "claude",
  versionArgs: ["--version"],
  probeArgs: ["auth", "status"],
  successPattern: '"loggedIn":\\s*true',
};

const codexConfig = {
  command: "codex",
  versionArgs: ["--version"],
  probeArgs: ["exec", "-"],
  probeStdin: "Respond with exactly: PONG",
};

const cursorConfig = {
  command: "cursor-agent",
  versionArgs: ["--version"],
  probeArgs: ["status"],
  exitCodeOnly: true,
};

function makeHealthCheck(processRunner: { execute: ReturnType<typeof vi.fn> }, logger: ReturnType<typeof makeMockLogger>) {
  return new RuntimeHealthCheck(
    processRunner as never,
    { "claude-code": claudeConfig, codex: codexConfig, cursor: cursorConfig },
    logger as never,
  );
}

describe("RuntimeHealthCheck.buildRuntimeConfigs()", () => {
  it("builds configs for all three runtimes with their expected shapes", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      ["--print"],
      "codex",
      ["exec", "-"],
      "cursor-agent",
    );

    expect(configs["claude-code"]).toMatchObject({
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
      successPattern: '"loggedIn":\\s*true',
    });
    expect(configs.codex).toMatchObject({
      command: "codex",
      versionArgs: ["--version"],
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
    });
    expect(configs.cursor).toMatchObject({
      command: "cursor-agent",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes() / getLastResult()", () => {
  it("returns the set of runtimes actually used by AGENT_STAGES (claude-code and codex, but not cursor)", () => {
    const healthCheck = makeHealthCheck(makeMockProcessRunner(), makeMockLogger());
    const required = healthCheck.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });

  it("returns undefined before any preflight has run", () => {
    const healthCheck = makeHealthCheck(makeMockProcessRunner(), makeMockLogger());
    expect(healthCheck.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight() — aggregate pass/fail", () => {
  it("resolves ok:true, lists skippedRuntimes, and stores the result when every required runtime passes", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.2.3");
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      if (opts.command === "codex") return ok("PONG");
      throw new Error(`unexpected call: ${opts.command} ${opts.args.join(" ")}`);
    });
    const logger = makeMockLogger();
    const healthCheck = makeHealthCheck(processRunner, logger);

    const result = await healthCheck.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"].sort());
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    expect(healthCheck.getLastResult()).toBe(result);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("rejects with PreflightError carrying the failure details when a runtime fails, and still stores the result", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.2.3");
      if (opts.command === "claude") return fail(1, "", "not logged in");
      if (opts.command === "codex") return ok("PONG");
      throw new Error("unexpected call");
    });
    const logger = makeMockLogger();
    const healthCheck = makeHealthCheck(processRunner, logger);

    const err = await healthCheck.runPreflight().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PreflightError);
    const preflightError = err as PreflightError;
    expect(preflightError.result.ok).toBe(false);
    expect(healthCheck.getLastResult()).toBe(preflightError.result);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: [
          expect.objectContaining({
            runtime: "claude-code",
            authError: expect.stringContaining("expected pattern not found"),
          }),
        ],
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });

  it("probes required runtimes concurrently via Promise.all (execute called for binary+auth of each)", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    await healthCheck.runPreflight();

    expect(processRunner.execute).toHaveBeenCalledTimes(4);
  });
});

describe("RuntimeHealthCheck — binary check failure modes (via runPreflight)", () => {
  it("skips the auth check and reports it as skipped when the binary check fails with a non-zero exit code", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args[0] === "--version") {
        return fail(127, "", "command not found");
      }
      if (opts.command === "codex" && opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "codex") return ok("PONG");
      throw new Error("auth check should have been skipped for claude");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = await healthCheck.runPreflight().catch((e: unknown) => e as PreflightError);

    const claudeResult = err.result.results.find((r: RuntimeProbeResult) => r.runtime === "claude-code")!;
    expect(claudeResult.binaryCheck.ok).toBe(false);
    expect(claudeResult.binaryCheck.error).toContain("Exit code 127");
    expect(claudeResult.authCheck).toEqual({ ok: false, durationMs: 0, error: "Skipped: binary check failed" });
  });

  it("reports a timeout error on the binary check when the process times out", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args[0] === "--version") {
        return { stdout: "", stderr: "", exitCode: 1, durationMs: 5000, timedOut: true };
      }
      if (opts.command === "codex" && opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "codex") return ok("PONG");
      throw new Error("unreachable");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;

    const claudeResult = err.result.results.find((r: RuntimeProbeResult) => r.runtime === "claude-code")!;
    expect(claudeResult.binaryCheck.ok).toBe(false);
    expect(claudeResult.binaryCheck.error).toBe("Timed out after 5000ms");
  });

  it("catches a rejected execute() call during the binary check and reports its message as the error", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args[0] === "--version") {
        throw new AgentTimeoutError("claude-code/binary", 5000);
      }
      if (opts.command === "codex" && opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "codex") return ok("PONG");
      throw new Error("unreachable");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;

    const claudeResult = err.result.results.find((r: RuntimeProbeResult) => r.runtime === "claude-code")!;
    expect(claudeResult.binaryCheck.ok).toBe(false);
    expect(claudeResult.binaryCheck.error).toContain('Agent "claude-code/binary" timed out');
  });

  it("catches a rejected execute() call that throws a non-Error value and stringifies it", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args[0] === "--version") {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw "binary crashed: segfault";
      }
      if (opts.command === "codex" && opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "codex") return ok("PONG");
      throw new Error("unreachable");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;

    const claudeResult = err.result.results.find((r: RuntimeProbeResult) => r.runtime === "claude-code")!;
    expect(claudeResult.binaryCheck.ok).toBe(false);
    expect(claudeResult.binaryCheck.error).toBe("binary crashed: segfault");
  });

  it("extracts only the first line of stdout (truncated to 100 chars) as the version string", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args[0] === "--version") {
        return ok("claude-cli 1.2.3\nextra line that should be ignored");
      }
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      if (opts.args[0] === "--version") return ok("1.0.0");
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const result = await healthCheck.runPreflight();

    const claudeResult = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.binaryCheck.version).toBe("claude-cli 1.2.3");
  });
});

describe("RuntimeHealthCheck — auth check branches", () => {
  it("successPattern branch: passes when the pattern matches stdout+stderr", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": true, "user": "me"}');
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const result = await healthCheck.runPreflight();
    const claudeResult = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.authCheck).toEqual({ ok: true, durationMs: expect.any(Number) });
  });

  it("successPattern branch: fails with a descriptive error when the pattern does not match", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": false}');
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claudeResult = err.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.authCheck.ok).toBe(false);
    expect(claudeResult.authCheck.error).toContain("expected pattern not found");
  });

  it("successPattern branch: times out and reports a timeout-specific error", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") {
        return { stdout: "", stderr: "", exitCode: 1, durationMs: 30000, timedOut: true };
      }
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claudeResult = err.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.authCheck.ok).toBe(false);
    expect(claudeResult.authCheck.error).toBe("Auth probe timed out after 30000ms");
  });

  it("successPattern branch: catches a rejected execute() call and reports its message", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") throw new Error("ENOENT: no such binary");
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claudeResult = err.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.authCheck.ok).toBe(false);
    expect(claudeResult.authCheck.error).toBe("ENOENT: no such binary");
  });

  it("successPattern branch: catches a rejected execute() call that throws a non-Error value and stringifies it", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      if (opts.command === "claude") throw { code: "EPIPE" };
      return ok("PONG");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claudeResult = err.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.authCheck.ok).toBe(false);
    expect(claudeResult.authCheck.error).toBe("[object Object]");
  });

  it("pong fallback branch (codex, no successPattern/exitCodeOnly): passes when exit 0 and output contains 'pong' (case-insensitive)", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      return ok("pong\n");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const result = await healthCheck.runPreflight();
    const codexResult = result.results.find((r) => r.runtime === "codex")!;
    expect(codexResult.authCheck.ok).toBe(true);
  });

  it("pong fallback branch: fails with the exit code and stderr when exit is non-zero and no pong is present", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      return fail(1, "", "model unreachable");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const codexResult = err.result.results.find((r) => r.runtime === "codex")!;
    expect(codexResult.authCheck.ok).toBe(false);
    expect(codexResult.authCheck.error).toContain("Exit code 1");
    expect(codexResult.authCheck.error).toContain("model unreachable");
  });

  it("pong fallback branch: passes on non-zero exit if pong is nonetheless present in the output", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      return fail(1, "PONG", "some non-fatal warning");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const result = await healthCheck.runPreflight();
    const codexResult = result.results.find((r) => r.runtime === "codex")!;
    expect(codexResult.authCheck.ok).toBe(true);
  });

  it("pong fallback branch: fails when exit is 0 but the expected response text is absent", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      if (opts.command === "claude") return ok('{"loggedIn": true}');
      return ok("some unrelated chatter");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const err = (await healthCheck.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const codexResult = err.result.results.find((r) => r.runtime === "codex")!;
    expect(codexResult.authCheck.ok).toBe(false);
    expect(codexResult.authCheck.error).toContain("did not return expected response");
  });

  it("exitCodeOnly branch (cursor, unreachable from runPreflight since cursor is never required): passes on exit 0", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockResolvedValue(ok("", ""));
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    // cursor is skipped by runPreflight (never part of AGENT_STAGES), so we
    // exercise the private probe path directly to cover the exitCodeOnly branch.
    const probeRuntime = (
      healthCheck as unknown as { probeRuntime: (r: "cursor") => Promise<RuntimeProbeResult> }
    ).probeRuntime.bind(healthCheck);

    const result = await probeRuntime("cursor");
    expect(result.authCheck).toEqual({ ok: true, durationMs: expect.any(Number) });
  });

  it("exitCodeOnly branch: fails on non-zero exit with stderr (falling back to stdout if stderr is empty)", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return ok("1.0.0");
      return fail(2, "status: not authenticated", "");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const probeRuntime = (
      healthCheck as unknown as { probeRuntime: (r: "cursor") => Promise<RuntimeProbeResult> }
    ).probeRuntime.bind(healthCheck);

    const result = await probeRuntime("cursor");
    expect(result.authCheck.ok).toBe(false);
    expect(result.authCheck.error).toContain("Exit code 2");
    expect(result.authCheck.error).toContain("status: not authenticated");
  });

  it("exitCodeOnly branch: a failing binary check skips the auth check entirely", async () => {
    const processRunner = makeMockProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return fail(127, "", "not found");
      throw new Error("auth check should not run");
    });
    const healthCheck = makeHealthCheck(processRunner, makeMockLogger());

    const probeRuntime = (
      healthCheck as unknown as { probeRuntime: (r: "cursor") => Promise<RuntimeProbeResult> }
    ).probeRuntime.bind(healthCheck);

    const result = await probeRuntime("cursor");
    expect(result.binaryCheck.ok).toBe(false);
    expect(result.authCheck).toEqual({ ok: false, durationMs: 0, error: "Skipped: binary check failed" });
  });
});
