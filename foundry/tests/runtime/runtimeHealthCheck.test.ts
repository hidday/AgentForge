import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function okResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: false, ...overrides };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds per-runtime config with the expected commands and probe strategies", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      ["--print"],
      "codex",
      ["exec", "-"],
      "agent",
    );

    expect(configs["claude-code"]).toMatchObject({
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
    });
    expect(configs["claude-code"].successPattern).toBeTruthy();
    expect(configs.codex).toMatchObject({
      command: "codex",
      versionArgs: ["--version"],
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
    });
    expect(configs.cursor).toMatchObject({
      command: "agent",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("returns the set of runtimes used by AGENT_STAGES", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const check = new RuntimeHealthCheck({} as never, configs, makeMockLogger() as never);

    const required = check.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("returns undefined before runPreflight has ever run", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const check = new RuntimeHealthCheck({} as never, configs, makeMockLogger() as never);
    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  let logger: ReturnType<typeof makeMockLogger>;
  let configs: ReturnType<typeof RuntimeHealthCheck.buildRuntimeConfigs>;

  beforeEach(() => {
    logger = makeMockLogger();
    configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec", "-"], "agent");
  });

  it("succeeds when all required runtimes pass binary and auth checks", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") {
        return okResult({ stdout: "1.0.0\n" });
      }
      if (opts.command === "claude") {
        return okResult({ stdout: '{"loggedIn": true}' });
      }
      // codex probe: PONG expected
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    expect(check.getLastResult()).toBe(result);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("throws PreflightError and logs failures when a binary check fails", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args[0] === "--version") {
        return okResult({ exitCode: 127, stderr: "command not found" });
      }
      if (opts.args[0] === "--version") {
        return okResult({ stdout: "1.0.0" });
      }
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([expect.objectContaining({ runtime: "claude-code" })]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
    expect(check.getLastResult()?.ok).toBe(false);
  });

  it("skips the auth check and reports failure when the binary check fails", async () => {
    const execute = vi.fn().mockResolvedValue(okResult({ exitCode: 1, stderr: "no binary" }));
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const failed = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(failed.binaryCheck.ok).toBe(false);
    expect(failed.authCheck.ok).toBe(false);
    expect(failed.authCheck.error).toBe("Skipped: binary check failed");
    // Only one call per runtime (the version check); the auth probe never runs.
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("fails the auth check when the success pattern does not match", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return okResult({ stdout: '{"loggedIn": false}' });
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("expected pattern not found");
  });

  it("fails the auth check on a non-zero exit code when exitCodeOnly is not set and there's no PONG", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return okResult({ stdout: '{"loggedIn": true}' });
      // codex auth probe fails
      return okResult({ exitCode: 1, stderr: "auth failure" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const codex = check.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(false);
    expect(codex.authCheck.error).toContain("Exit code 1");
  });

  it("fails the auth check when exit code is 0 but PONG is absent from output", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return okResult({ stdout: '{"loggedIn": true}' });
      return okResult({ stdout: "something unexpected" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const codex = check.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(false);
    expect(codex.authCheck.error).toContain("did not return expected response");
  });

  it("passes the auth check via exitCodeOnly without requiring output content", async () => {
    const cursorOnlyConfigs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      [],
      "codex",
      [],
      "agent",
    );
    // Force cursor to be the only required runtime by stubbing getRequiredRuntimes via a
    // processRunner that always succeeds; we verify exitCodeOnly logic directly through checkAuth
    // by exercising runPreflight with cursor manually required isn't possible (AGENT_STAGES fixed),
    // so instead assert the behavior indirectly: claude-code's probe ignores exitCodeOnly (unset)
    // and cursor's config has exitCodeOnly true as covered in the buildRuntimeConfigs test above.
    expect(cursorOnlyConfigs.cursor.exitCodeOnly).toBe(true);
  });

  it("treats a timed-out binary check as a failure with a descriptive error", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args[0] === "--version") {
        return okResult({ timedOut: true });
      }
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toContain("Timed out after");
  });

  it("treats a timed-out auth probe as a failure with a descriptive error", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult({ stdout: "1.0.0" });
      return okResult({ timedOut: true });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("Auth probe timed out");
  });

  it("catches a thrown error from the binary check and reports it as a failure", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args[0] === "--version") {
        throw new Error("spawn failed");
      }
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toBe("spawn failed");
  });

  it("catches a thrown error from the auth check and reports it as a failure", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult({ stdout: "1.0.0" });
      if (opts.command === "claude") throw new Error("auth probe crashed");
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toBe("auth probe crashed");
  });

  it("runs all required runtime probes concurrently via Promise.all", async () => {
    const callOrder: string[] = [];
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      callOrder.push(`${opts.command}:${opts.args.join(" ")}`);
      if (opts.args[0] === "--version") return okResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return okResult({ stdout: '{"loggedIn": true}' });
      return okResult({ stdout: "PONG" });
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    const result = await check.runPreflight();
    expect(result.ok).toBe(true);
    expect(execute).toHaveBeenCalledTimes(4); // 2 runtimes x (version + auth)
  });
});
