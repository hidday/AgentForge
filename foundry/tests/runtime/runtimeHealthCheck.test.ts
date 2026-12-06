import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";
import type { AgentRuntime } from "../../src/domain/types.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

type Handler = (options: ProcessSpawnOptions) => ProcessResult | Promise<ProcessResult>;

function makeMockProcessRunner(handler: Handler) {
  return { execute: vi.fn(handler) };
}

function okResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: false, ...overrides };
}

interface RuntimeConfigLike {
  command: string;
  versionArgs: string[];
  probeArgs: string[];
  probeStdin?: string;
  successPattern?: string;
  exitCodeOnly?: boolean;
}

/**
 * Builds the full Record<AgentRuntime, RuntimeConfig> the constructor needs.
 * `claude-code` and `codex` are the only runtimes ever "required" (driven by
 * AGENT_STAGES), so tests assign whichever auth-check shape they want to
 * exercise (successPattern / exitCodeOnly / default-pong) to those two slots
 * directly; the `cursor` slot is always present but never probed.
 */
function makeConfigs(overrides: {
  "claude-code"?: Partial<RuntimeConfigLike>;
  codex?: Partial<RuntimeConfigLike>;
  cursor?: Partial<RuntimeConfigLike>;
}): Record<AgentRuntime, RuntimeConfigLike> {
  return {
    "claude-code": {
      command: "claude-cmd",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
      ...overrides["claude-code"],
    },
    codex: {
      command: "codex-cmd",
      versionArgs: ["--version"],
      probeArgs: ["exec", "-"],
      ...overrides.codex,
    },
    cursor: {
      command: "cursor-cmd",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
      ...overrides.cursor,
    },
  };
}

describe("RuntimeHealthCheck.getRequiredRuntimes()", () => {
  it("derives the required runtime set from AGENT_STAGES, excluding cursor (never used by a stage)", () => {
    const health = new RuntimeHealthCheck(
      {} as never,
      makeConfigs({}) as never,
      makeMockLogger() as never,
    );

    const required = health.getRequiredRuntimes();

    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
    expect(required.size).toBe(2);
  });
});

describe("RuntimeHealthCheck.getLastResult()", () => {
  it("is undefined before runPreflight has ever run", () => {
    const health = new RuntimeHealthCheck(
      {} as never,
      makeConfigs({}) as never,
      makeMockLogger() as never,
    );

    expect(health.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.buildRuntimeConfigs()", () => {
  it("builds the fixed per-runtime probe configuration for each CLI", () => {
    const codexBaseArgs = ["exec", "-"];
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      ["--some-claude-flag"],
      "codex",
      codexBaseArgs,
      "cursor-agent",
    );

    expect(configs["claude-code"]).toMatchObject({
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
    });
    expect(configs["claude-code"].successPattern).toBe('"loggedIn":\\s*true');

    expect(configs.codex).toMatchObject({
      command: "codex",
      versionArgs: ["--version"],
      probeStdin: "Respond with exactly: PONG",
    });
    // probeArgs is the codex base args passed straight through.
    expect(configs.codex.probeArgs).toBe(codexBaseArgs);

    expect(configs.cursor).toMatchObject({
      command: "cursor-agent",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.runPreflight() — all healthy", () => {
  it("resolves ok:true when every required runtime's binary and auth checks pass", async () => {
    const configs = makeConfigs({
      "claude-code": { successPattern: '"loggedIn":\\s*true' },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.command === "claude-cmd" && options.args.includes("--version")) {
        return okResult({ stdout: "claude-cli v1.2.3\nextra line\n" });
      }
      if (options.command === "claude-cmd") {
        return okResult({ stdout: '{"loggedIn": true}' });
      }
      if (options.command === "codex-cmd" && options.args.includes("--version")) {
        return okResult({ stdout: "codex 0.9.0" });
      }
      if (options.command === "codex-cmd") {
        return okResult({ stdout: "PONG" });
      }
      throw new Error(`unexpected command ${options.command}`);
    });
    const logger = makeMockLogger();

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      logger as never,
    );

    const result = await health.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    expect(result.totalDurationMs).toBeGreaterThanOrEqual(0);

    const claudeProbe = result.results.find((r) => r.runtime === "claude-code")!;
    // Only the first line is kept, and it is sliced to 100 chars.
    expect(claudeProbe.binaryCheck.version).toBe("claude-cli v1.2.3");
    expect(claudeProbe.binaryCheck.ok).toBe(true);
    expect(claudeProbe.authCheck.ok).toBe(true);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
    expect(logger.error).not.toHaveBeenCalled();

    // getLastResult() reflects the successful run.
    expect(health.getLastResult()).toBe(result);
  });

  it("slices an overlong first stdout line down to 100 characters", async () => {
    const configs = makeConfigs({});
    const longLine = "v".repeat(150);

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) {
        return okResult({ stdout: `${longLine}\n` });
      }
      // Default-pong auth path for both runtimes.
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    const result = await health.runPreflight();

    expect(result.ok).toBe(true);
    for (const probe of result.results) {
      expect(probe.binaryCheck.version).toHaveLength(100);
      expect(probe.binaryCheck.version).toBe(longLine.slice(0, 100));
    }
  });
});

describe("RuntimeHealthCheck.runPreflight() — binary check failures", () => {
  it("skips the auth check and fails overall when a binary check exits non-zero", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.command === "codex-cmd" && options.args.includes("--version")) {
        return okResult({ stdout: "", stderr: "command not found", exitCode: 127 });
      }
      if (options.args.includes("--version")) {
        return okResult({ stdout: "claude 1.0.0" });
      }
      // claude-code auth check only ever runs; codex auth should be skipped.
      return okResult({ stdout: "PONG" });
    });
    const logger = makeMockLogger();

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      logger as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: [
          expect.objectContaining({
            runtime: "codex",
            binaryError: expect.stringContaining("Exit code 127: command not found"),
          }),
        ],
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );

    // Last result is still recorded even though runPreflight rejected.
    const lastResult = health.getLastResult();
    expect(lastResult?.ok).toBe(false);
    const codexProbe = lastResult?.results.find((r) => r.runtime === "codex");
    expect(codexProbe?.binaryCheck.ok).toBe(false);
    expect(codexProbe?.authCheck).toEqual({
      ok: false,
      durationMs: 0,
      error: "Skipped: binary check failed",
    });
  });

  it("reports a timeout error when the binary version check times out", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.command === "claude-cmd" && options.args.includes("--version")) {
        return okResult({ stdout: "", exitCode: 1, timedOut: true });
      }
      if (options.args.includes("--version")) {
        return okResult({ stdout: "codex 1.0.0" });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    let caught: PreflightError | undefined;
    try {
      await health.runPreflight();
    } catch (err) {
      caught = err as PreflightError;
    }

    expect(caught).toBeInstanceOf(PreflightError);
    const claudeProbe = caught!.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.binaryCheck.ok).toBe(false);
    expect(claudeProbe.binaryCheck.error).toBe("Timed out after 5000ms");
  });

  it("catches a thrown Error from the process runner during the binary check", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.command === "claude-cmd" && options.args.includes("--version")) {
        throw new Error("spawn ENOENT");
      }
      if (options.args.includes("--version")) {
        return okResult({ stdout: "codex 1.0.0" });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    let caught: PreflightError | undefined;
    try {
      await health.runPreflight();
    } catch (err) {
      caught = err as PreflightError;
    }

    const claudeProbe = caught!.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.binaryCheck.ok).toBe(false);
    expect(claudeProbe.binaryCheck.error).toBe("spawn ENOENT");
  });

  it("stringifies a non-Error thrown value from the process runner during the binary check", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.command === "claude-cmd" && options.args.includes("--version")) {
        throw "raw string failure";
      }
      if (options.args.includes("--version")) {
        return okResult({ stdout: "codex 1.0.0" });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    let caught: PreflightError | undefined;
    try {
      await health.runPreflight();
    } catch (err) {
      caught = err as PreflightError;
    }

    const claudeProbe = caught!.result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.binaryCheck.error).toBe("raw string failure");
  });
});

describe("RuntimeHealthCheck.runPreflight() — auth check: successPattern", () => {
  it("passes when the configured regex matches the probe output", async () => {
    const configs = makeConfigs({
      "claude-code": { successPattern: '"loggedIn":\\s*true' },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") return okResult({ stdout: '{"loggedIn":   true}' });
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    const result = await health.runPreflight();
    const claudeProbe = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.ok).toBe(true);
  });

  it("fails with a diagnostic error when the configured regex does not match", async () => {
    const configs = makeConfigs({
      "claude-code": { successPattern: '"loggedIn":\\s*true' },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        return okResult({ stdout: '{"loggedIn": false}', exitCode: 0 });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const lastResult = health.getLastResult()!;
    const claudeProbe = lastResult.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.ok).toBe(false);
    expect(claudeProbe.authCheck.error).toContain(
      "Auth check failed: expected pattern not found in output",
    );
    expect(claudeProbe.authCheck.error).toContain('{"loggedIn": false}');
  });
});

describe("RuntimeHealthCheck.runPreflight() — auth check: exitCodeOnly", () => {
  it("passes on exit code 0 alone, with no pattern required", async () => {
    const configs = makeConfigs({
      codex: { exitCodeOnly: true },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "codex-cmd") return okResult({ stdout: "", exitCode: 0 });
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    const result = await health.runPreflight();
    const codexProbe = result.results.find((r) => r.runtime === "codex")!;
    expect(codexProbe.authCheck.ok).toBe(true);
  });

  it("fails with the exit code and stderr tail when the exit code is non-zero", async () => {
    const configs = makeConfigs({
      codex: { exitCodeOnly: true },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "codex-cmd") {
        return okResult({ stdout: "", stderr: "not logged in", exitCode: 3 });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const codexProbe = health.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codexProbe.authCheck.ok).toBe(false);
    expect(codexProbe.authCheck.error).toBe("Exit code 3: not logged in");
  });

  it("falls back to stdout for the error tail when stderr is empty", async () => {
    const configs = makeConfigs({
      codex: { exitCodeOnly: true },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "codex-cmd") {
        return okResult({ stdout: "denied: no session", stderr: "", exitCode: 1 });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const codexProbe = health.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codexProbe.authCheck.error).toBe("Exit code 1: denied: no session");
  });
});

describe("RuntimeHealthCheck.runPreflight() — auth check: default PONG pattern", () => {
  it("passes when the probe echoes PONG, even if the exit code is non-zero", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        return okResult({ stdout: "pong received", exitCode: 1, stderr: "warn: slow" });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    const result = await health.runPreflight();
    const claudeProbe = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.ok).toBe(true);
  });

  it("fails on non-zero exit code when no PONG is present in the output", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        return okResult({ stdout: "", stderr: "connection refused", exitCode: 7 });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claudeProbe = health.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.ok).toBe(false);
    expect(claudeProbe.authCheck.error).toBe("Exit code 7: connection refused");
  });

  it("fails with a diagnostic message when exit code is 0 but no PONG is present", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        return okResult({ stdout: "unexpected quiet response", exitCode: 0 });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claudeProbe = health.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.ok).toBe(false);
    expect(claudeProbe.authCheck.error).toContain("Auth probe did not return expected response");
    expect(claudeProbe.authCheck.error).toContain("unexpected quiet response");
  });

  it("reports a timeout error when the auth probe times out", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        return okResult({ stdout: "", exitCode: 1, timedOut: true });
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claudeProbe = health.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.ok).toBe(false);
    expect(claudeProbe.authCheck.error).toBe("Auth probe timed out after 30000ms");
  });

  it("catches a thrown Error from the process runner during the auth check", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        throw new Error("socket hang up");
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claudeProbe = health.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.error).toBe("socket hang up");
  });

  it("stringifies a non-Error thrown value from the process runner during the auth check", async () => {
    const configs = makeConfigs({});

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      if (options.command === "claude-cmd") {
        throw { code: "WEIRD" };
      }
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claudeProbe = health.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claudeProbe.authCheck.error).toBe(String({ code: "WEIRD" }));
  });
});

describe("RuntimeHealthCheck.runPreflight() — stdin and probe arg plumbing", () => {
  it("passes probeStdin through to the auth-check process call", async () => {
    const configs = makeConfigs({
      codex: { probeStdin: "Respond with exactly: PONG" },
    });

    const processRunner = makeMockProcessRunner((options) => {
      if (options.args.includes("--version")) return okResult({ stdout: "v1" });
      return okResult({ stdout: "PONG" });
    });

    const health = new RuntimeHealthCheck(
      processRunner as never,
      configs as never,
      makeMockLogger() as never,
    );

    await health.runPreflight();

    const authCall = processRunner.execute.mock.calls.find(
      ([opts]) => opts.command === "codex-cmd" && !opts.args.includes("--version"),
    )!;
    expect(authCall[0].stdinData).toBe("Respond with exactly: PONG");
  });
});
