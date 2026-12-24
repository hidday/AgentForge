import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 5, timedOut: false, ...overrides };
}

/**
 * runPreflight() probes every required runtime concurrently via Promise.all, so a mock
 * built from sequential mockResolvedValueOnce() calls races: whichever runtime's
 * checkBinary() happens to call execute() first consumes the first queued value. These
 * tests instead dispatch on (command, whether this is the version probe or the auth
 * probe) so each runtime gets its own deterministic responses regardless of scheduling.
 */
function makeDispatchingProcessRunner(responses: {
  claudeVersion?: Partial<ProcessResult>;
  claudeAuth?: Partial<ProcessResult>;
  codexVersion?: Partial<ProcessResult>;
  codexAuth?: Partial<ProcessResult>;
}) {
  const execute = vi.fn(async (options: ProcessSpawnOptions): Promise<ProcessResult> => {
    const isVersionProbe = options.args.includes("--version");
    if (options.command === "claude") {
      return makeResult(isVersionProbe ? responses.claudeVersion : responses.claudeAuth);
    }
    if (options.command === "codex") {
      return makeResult(isVersionProbe ? responses.codexVersion : responses.codexAuth);
    }
    throw new Error(`unexpected command in test: ${options.command}`);
  });
  return { execute };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds configs keyed by runtime with the expected probe shape per runtime", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor-agent");

    expect(configs["claude-code"]).toMatchObject({ command: "claude", probeArgs: ["auth", "status"] });
    expect(configs.codex).toMatchObject({
      command: "codex",
      probeArgs: ["exec"],
      probeStdin: "Respond with exactly: PONG",
    });
    expect(configs.cursor).toMatchObject({ command: "cursor-agent", probeArgs: ["status"], exitCodeOnly: true });
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("only includes runtimes actually used by a configured agent stage (cursor is unused)", () => {
    const processRunner = { execute: vi.fn() };
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor-agent");
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const required = check.getRequiredRuntimes();

    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("returns undefined before any preflight has run", () => {
    const processRunner = { execute: vi.fn() };
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor-agent");
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  let configs: ReturnType<typeof RuntimeHealthCheck.buildRuntimeConfigs>;

  beforeEach(() => {
    configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor-agent");
  });

  it("resolves ok when every required runtime's binary and auth checks pass, and caches the result", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { stdout: "1.0.0" },
      claudeAuth: { stdout: '{"loggedIn": true}' },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { stdout: "PONG" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(check.getLastResult()).toBe(result);
  });

  it("throws PreflightError carrying the failure detail when a binary check fails", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { exitCode: 127, stderr: "command not found" },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { stdout: "PONG" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    try {
      await check.runPreflight();
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PreflightError);
      const failed = (err as PreflightError).result.results.find((r) => r.runtime === "claude-code")!;
      expect(failed.binaryCheck.ok).toBe(false);
      expect(failed.binaryCheck.error).toContain("Exit code 127");
      expect(failed.authCheck.ok).toBe(false);
      expect(failed.authCheck.error).toContain("Skipped: binary check failed");
    }
  });

  it("fails the auth check when the success pattern is not found in output", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { stdout: "1.0.0" },
      claudeAuth: { stdout: '{"loggedIn": false}' },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { stdout: "PONG" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
  });

  it("exitCodeOnly auth check (cursor) passes on exit code 0 and fails on non-zero exit, regardless of output content", async () => {
    // cursor is never a required runtime (no AGENT_STAGES use it), so its exitCodeOnly
    // branch in the private checkAuth() is exercised directly here rather than via runPreflight().
    const processRunner = { execute: vi.fn() };
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);
    const privateCheckAuth = (
      check as unknown as {
        checkAuth: (config: (typeof configs)["cursor"]) => Promise<{ ok: boolean; error?: string }>;
      }
    ).checkAuth.bind(check);

    processRunner.execute.mockResolvedValueOnce(makeResult({ exitCode: 0, stdout: "anything" }));
    const passing = await privateCheckAuth(configs.cursor);
    expect(passing.ok).toBe(true);

    processRunner.execute.mockResolvedValueOnce(makeResult({ exitCode: 1, stderr: "denied" }));
    const failing = await privateCheckAuth(configs.cursor);
    expect(failing.ok).toBe(false);
    expect(failing.error).toContain("Exit code 1");
  });

  it("treats a timed-out binary check as a failure with a descriptive error", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { timedOut: true },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { stdout: "PONG" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    try {
      await check.runPreflight();
      expect.unreachable();
    } catch (err) {
      const failed = (err as PreflightError).result.results.find((r) => r.runtime === "claude-code")!;
      expect(failed.binaryCheck.error).toContain("Timed out after");
    }
  });

  it("treats a timed-out auth check as a failure with a descriptive error", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { stdout: "1.0.0" },
      claudeAuth: { timedOut: true },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { stdout: "PONG" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    try {
      await check.runPreflight();
      expect.unreachable();
    } catch (err) {
      const failed = (err as PreflightError).result.results.find((r) => r.runtime === "claude-code")!;
      expect(failed.authCheck.error).toContain("Auth probe timed out");
    }
  });

  it("treats an exception thrown by processRunner.execute as a binary check failure", async () => {
    const processRunner = {
      execute: vi.fn(async (options: ProcessSpawnOptions) => {
        if (options.command === "claude") throw new Error("spawn failed");
        return makeResult(options.args.includes("--version") ? { stdout: "2.0.0" } : { stdout: "PONG" });
      }),
    };
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    try {
      await check.runPreflight();
      expect.unreachable();
    } catch (err) {
      const failed = (err as PreflightError).result.results.find((r) => r.runtime === "claude-code")!;
      expect(failed.binaryCheck.error).toBe("spawn failed");
    }
  });

  it("falls back to the PONG-based auth check for codex when exit code is non-zero but output still contains pong", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { stdout: "1.0.0" },
      claudeAuth: { stdout: '{"loggedIn": true}' },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { exitCode: 1, stdout: "PONG anyway" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
  });

  it("fails the PONG-based auth check for codex when exit code is non-zero and output has no pong", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { stdout: "1.0.0" },
      claudeAuth: { stdout: '{"loggedIn": true}' },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { exitCode: 1, stderr: "no response" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
  });

  it("fails the PONG-based auth check for codex when exit code is 0 but output has no pong", async () => {
    const processRunner = makeDispatchingProcessRunner({
      claudeVersion: { stdout: "1.0.0" },
      claudeAuth: { stdout: '{"loggedIn": true}' },
      codexVersion: { stdout: "2.0.0" },
      codexAuth: { exitCode: 0, stdout: "unexpected reply" },
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    try {
      await check.runPreflight();
      expect.unreachable();
    } catch (err) {
      const failed = (err as PreflightError).result.results.find((r) => r.runtime === "codex")!;
      expect(failed.authCheck.error).toContain("Auth probe did not return expected response");
    }
  });
});
