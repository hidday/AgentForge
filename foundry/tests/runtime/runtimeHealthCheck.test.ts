import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";
import { PreflightError } from "../../src/utils/errors.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeProcessRunner() {
  return { execute: vi.fn() };
}

function okResult(stdout = "", stderr = "", exitCode = 0): ProcessResult {
  return { stdout, stderr, exitCode, durationMs: 5, timedOut: false };
}

const configs = RuntimeHealthCheck.buildRuntimeConfigs(
  "claude-mock",
  [],
  "codex-mock",
  ["exec", "-"],
  "cursor-mock",
);

describe("RuntimeHealthCheck.buildRuntimeConfigs()", () => {
  it("builds a claude-code config with --version and an auth-status success pattern", () => {
    expect(configs["claude-code"]).toMatchObject({
      command: "claude-mock",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
      successPattern: '"loggedIn":\\s*true',
    });
  });

  it("builds a codex config with the base args and a PONG stdin probe", () => {
    expect(configs.codex).toMatchObject({
      command: "codex-mock",
      versionArgs: ["--version"],
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
    });
  });

  it("builds a cursor config that only checks the exit code", () => {
    expect(configs.cursor).toMatchObject({
      command: "cursor-mock",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes() / getLastResult()", () => {
  it("derives the required runtime set from AGENT_STAGES (claude-code and codex, not cursor)", () => {
    const processRunner = makeProcessRunner();
    const health = new RuntimeHealthCheck(processRunner as never, configs, makeMockLogger() as never);

    const required = health.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });

  it("returns undefined before any preflight has run", () => {
    const processRunner = makeProcessRunner();
    const health = new RuntimeHealthCheck(processRunner as never, configs, makeMockLogger() as never);
    expect(health.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight()", () => {
  let processRunner: ReturnType<typeof makeProcessRunner>;
  let logger: ReturnType<typeof makeMockLogger>;

  beforeEach(() => {
    processRunner = makeProcessRunner();
    logger = makeMockLogger();
  });

  function wireExecute(
    byCommand: Record<string, { version?: ProcessResult; auth?: ProcessResult }>,
  ) {
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      const entry = byCommand[opts.command];
      if (!entry) throw new Error(`unexpected command ${opts.command}`);
      const isVersionProbe = opts.args[0] === "--version";
      const result = isVersionProbe ? entry.version : entry.auth;
      if (!result) throw new Error(`no stub configured for ${opts.command} ${opts.args.join(" ")}`);
      return result;
    });
  }

  it("passes when both required runtimes report a healthy binary and a successful auth probe", async () => {
    wireExecute({
      "claude-mock": {
        version: okResult("1.2.3"),
        auth: okResult('{"loggedIn":true}'),
      },
      "codex-mock": {
        version: okResult("0.9.0"),
        auth: okResult("PONG"),
      },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    const result = await health.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    for (const probe of result.results) {
      expect(probe.binaryCheck.ok).toBe(true);
      expect(probe.authCheck.ok).toBe(true);
    }
    expect(health.getLastResult()).toBe(result);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("throws PreflightError carrying the full result when a binary check fails, and skips its auth check", async () => {
    wireExecute({
      "claude-mock": {
        version: okResult("", "command not found", 127),
      },
      "codex-mock": {
        version: okResult("0.9.0"),
        auth: okResult("PONG"),
      },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const lastResult = health.getLastResult();
    expect(lastResult?.ok).toBe(false);
    const claude = lastResult?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toContain("Exit code 127");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toBe("Skipped: binary check failed");
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("surfaces the PreflightError's .result with per-runtime failures for downstream reporting", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":false}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("PONG") },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    try {
      await health.runPreflight();
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(PreflightError);
      const summary = (err as PreflightError).result;
      expect(summary.ok).toBe(false);
      const claude = summary.results.find((r) => r.runtime === "claude-code");
      expect(claude?.authCheck.ok).toBe(false);
    }
  });

  it("marks the binary check timed out and reports the timeout duration", async () => {
    wireExecute({
      "claude-mock": {
        version: { stdout: "", stderr: "", exitCode: 0, durationMs: 5000, timedOut: true },
      },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("PONG") },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toMatch(/Timed out after \d+ms/);
  });

  it("catches a thrown error from the binary-check subprocess call", async () => {
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude-mock") {
        throw new Error("ENOENT: spawn claude-mock");
      }
      return opts.args[0] === "--version" ? okResult("0.9.0") : okResult("PONG");
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toBe("ENOENT: spawn claude-mock");
  });

  it("fails the auth check when the successPattern does not match the probe output", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":false}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("PONG") },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toContain("expected pattern not found");
  });

  it("matches the successPattern against stderr as well as stdout", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult("", '{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("PONG") },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    const result = await health.runPreflight();
    expect(result.ok).toBe(true);
  });

  it("fails an exitCodeOnly auth check on a non-zero exit code", async () => {
    const cursorOnlyConfigs = {
      ...configs,
      codex: { ...configs.codex, exitCodeOnly: true, successPattern: undefined, probeStdin: undefined },
    };
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("", "not logged in", 1) },
    });

    const health = new RuntimeHealthCheck(processRunner as never, cursorOnlyConfigs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("Exit code 1");
  });

  it("falls back to stdout in the exitCodeOnly error message when stderr is empty", async () => {
    const exitOnlyConfigs = {
      ...configs,
      codex: { ...configs.codex, exitCodeOnly: true, successPattern: undefined, probeStdin: undefined },
    };
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("auth failed: no session", "", 1) },
    });

    const health = new RuntimeHealthCheck(processRunner as never, exitOnlyConfigs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("auth failed: no session");
  });

  it("passes an exitCodeOnly auth check on exit code 0 regardless of output", async () => {
    const exitOnlyConfigs = {
      ...configs,
      codex: { ...configs.codex, exitCodeOnly: true, successPattern: undefined, probeStdin: undefined },
    };
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("whatever, who cares", "", 0) },
    });

    const health = new RuntimeHealthCheck(processRunner as never, exitOnlyConfigs, logger as never);
    const result = await health.runPreflight();
    expect(result.ok).toBe(true);
  });

  it("treats a PONG match as success even when the exit code is non-zero", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("PONG", "warning: slow network", 1) },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    const result = await health.runPreflight();
    expect(result.ok).toBe(true);
  });

  it("fails the PONG-style auth check on non-zero exit with no PONG in the output", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("", "connection refused", 1) },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("Exit code 1");
  });

  it("fails the PONG-style auth check on exit code 0 with no PONG in the output", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("some unrelated chatter", "", 0) },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("did not return expected response");
  });

  it("marks the auth probe timed out and reports the timeout duration", async () => {
    wireExecute({
      "claude-mock": { version: okResult("1.0.0"), auth: okResult('{"loggedIn":true}') },
      "codex-mock": {
        version: okResult("0.9.0"),
        auth: { stdout: "", stderr: "", exitCode: 0, durationMs: 30_000, timedOut: true },
      },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toMatch(/Auth probe timed out after \d+ms/);
  });

  it("catches a thrown error from the auth-check subprocess call", async () => {
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult("0.9.0");
      if (opts.command === "codex-mock") throw new Error("socket hang up");
      return okResult('{"loggedIn":true}');
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toBe("socket hang up");
  });

  it("stringifies a non-Error value thrown by the binary-check subprocess call", async () => {
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude-mock") {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw "boom, not an Error instance";
      }
      return opts.args[0] === "--version" ? okResult("0.9.0") : okResult("PONG");
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toBe("boom, not an Error instance");
  });

  it("stringifies a non-Error value thrown by the auth-check subprocess call", async () => {
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args[0] === "--version") return okResult("0.9.0");
      if (opts.command === "codex-mock") {
        // eslint-disable-next-line @typescript-eslint/no-throw-literal
        throw "auth boom, not an Error instance";
      }
      return okResult('{"loggedIn":true}');
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toBe("auth boom, not an Error instance");
  });

  it("truncates a long version string to 100 characters and takes only the first line", async () => {
    const longVersion = `${"v".repeat(150)}\nsecond line should be ignored`;
    wireExecute({
      "claude-mock": { version: okResult(longVersion), auth: okResult('{"loggedIn":true}') },
      "codex-mock": { version: okResult("0.9.0"), auth: okResult("PONG") },
    });

    const health = new RuntimeHealthCheck(processRunner as never, configs, logger as never);
    const result = await health.runPreflight();

    const claude = result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.version).toHaveLength(100);
    expect(claude?.binaryCheck.version).not.toContain("second line");
  });
});
