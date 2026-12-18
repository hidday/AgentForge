import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { AgentRuntime } from "../../src/domain/types.js";
import type { ProcessSpawnOptions, ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function okResult(stdout = "", exitCode = 0): ProcessResult {
  return { stdout, stderr: "", exitCode, durationMs: 1, timedOut: false };
}

type ConfigMap = ConstructorParameters<typeof RuntimeHealthCheck>[1];

function baseConfigs(overrides: {
  claude?: Partial<ConfigMap["claude-code"]>;
  codex?: Partial<ConfigMap["codex"]>;
} = {}): ConfigMap {
  return {
    "claude-code": {
      command: "claude-bin",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
      successPattern: '"loggedIn":\\s*true',
      ...overrides.claude,
    },
    codex: {
      command: "codex-bin",
      versionArgs: ["--version"],
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
      ...overrides.codex,
    },
    // cursor is never a required runtime per AGENT_STAGES, but the config map type
    // requires an entry for every AgentRuntime.
    cursor: {
      command: "cursor-bin",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    },
  };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds a config per runtime with the expected probe shapes", () => {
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

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("derives the required runtime set from AGENT_STAGES (cursor is unused)", () => {
    const healthCheck = new RuntimeHealthCheck(
      { execute: vi.fn() } as never,
      baseConfigs(),
      makeMockLogger() as never,
    );
    const required = healthCheck.getRequiredRuntimes();
    expect(required).toEqual(new Set<AgentRuntime>(["claude-code", "codex"]));
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("is undefined until runPreflight has completed at least once", async () => {
    const execute = vi.fn().mockResolvedValue(okResult("ok"));
    const healthCheck = new RuntimeHealthCheck(
      { execute } as never,
      baseConfigs(),
      makeMockLogger() as never,
    );
    expect(healthCheck.getLastResult()).toBeUndefined();

    execute.mockImplementation((options: ProcessSpawnOptions) => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve(okResult("PONG"));
    });
    await healthCheck.runPreflight();
    expect(healthCheck.getLastResult()).toBeDefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  it("passes when every required runtime's binary and auth checks succeed", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.2.3\n"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      // codex default pong probe
      return Promise.resolve(okResult("PONG"));
    });
    const logger = makeMockLogger();
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), logger as never);

    const result = await healthCheck.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    for (const r of result.results) {
      expect(r.binaryCheck.ok).toBe(true);
      expect(r.binaryCheck.version).toBe("v1.2.3");
      expect(r.authCheck.ok).toBe(true);
    }
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("fails and throws PreflightError when a binary check fails, skipping that runtime's auth check", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.command === "claude-bin" && options.args.includes("--version")) {
        return Promise.resolve(okResult("", 127));
      }
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      return Promise.resolve(okResult("PONG"));
    });
    const logger = makeMockLogger();
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), logger as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);

    const secondAttempt = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    expect(secondAttempt).toBeInstanceOf(PreflightError);
    const claude = secondAttempt.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toBe("Skipped: binary check failed");
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([expect.objectContaining({ runtime: "claude-code" })]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });

  it("marks binaryCheck failed on non-zero exit code with stderr in the error", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version") && options.command === "codex-bin") {
        return Promise.resolve({ stdout: "", stderr: "not found", exitCode: 1, durationMs: 1, timedOut: false });
      }
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      return Promise.resolve(okResult('{"loggedIn": true}'));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.binaryCheck.ok).toBe(false);
    expect(codex?.binaryCheck.error).toContain("Exit code 1");
    expect(codex?.binaryCheck.error).toContain("not found");
  });

  it("marks binaryCheck failed when the version probe reports timedOut", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version") && options.command === "claude-bin") {
        return Promise.resolve({ stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: true });
      }
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      return Promise.resolve(okResult("PONG"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toBe("Timed out after 5000ms");
  });

  it("marks binaryCheck failed when processRunner.execute throws for the version probe", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version") && options.command === "claude-bin") {
        return Promise.reject(new Error("spawn failed"));
      }
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      return Promise.resolve(okResult("PONG"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toBe("spawn failed");
  });

  it("fails authCheck when the successPattern does not match the auth probe output", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": false}'));
      return Promise.resolve(okResult("PONG"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toContain("expected pattern not found");
  });

  it("fails authCheck when the auth probe reports timedOut", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") {
        return Promise.resolve({ stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: true });
      }
      return Promise.resolve(okResult("PONG"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toBe("Auth probe timed out after 30000ms");
  });

  it("succeeds authCheck for exitCodeOnly configs when exit code is 0", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve(okResult("", 0));
    });
    const healthCheck = new RuntimeHealthCheck(
      { execute } as never,
      baseConfigs({ codex: { exitCodeOnly: true, successPattern: undefined, probeStdin: undefined } }),
      makeMockLogger() as never,
    );

    const result = await healthCheck.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(true);
  });

  it("fails authCheck for exitCodeOnly configs when exit code is non-zero", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve({ stdout: "", stderr: "denied", exitCode: 1, durationMs: 1, timedOut: false });
    });
    const healthCheck = new RuntimeHealthCheck(
      { execute } as never,
      baseConfigs({ codex: { exitCodeOnly: true, successPattern: undefined, probeStdin: undefined } }),
      makeMockLogger() as never,
    );

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("Exit code 1");
    expect(codex?.authCheck.error).toContain("denied");
  });

  it("succeeds the default pong probe when PONG is present even if exit code is non-zero", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve({ stdout: "PONG", stderr: "", exitCode: 1, durationMs: 1, timedOut: false });
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const result = await healthCheck.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(true);
  });

  it("fails the default pong probe on non-zero exit code with no pong", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve({ stdout: "", stderr: "boom", exitCode: 1, durationMs: 1, timedOut: false });
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("Exit code 1");
  });

  it("fails the default pong probe on exit code 0 but no pong in the output", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve(okResult("nothing useful"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("did not return expected response");
  });

  it("fails authCheck when processRunner.execute throws for the auth probe", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.reject(new Error("probe crashed"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toBe("probe crashed");
  });
});
