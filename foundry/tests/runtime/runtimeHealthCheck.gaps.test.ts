import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessSpawnOptions, ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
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
    cursor: {
      command: "cursor-bin",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    },
  };
}

describe("RuntimeHealthCheck — non-Error rejection stringification", () => {
  it("binaryCheck stringifies a non-Error rejection from the version probe", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version") && options.command === "claude-bin") {
        return Promise.reject("spawn ENOENT");
      }
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      return Promise.resolve(okResult("PONG"));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.error).toBe("spawn ENOENT");
  });

  it("authCheck stringifies a non-Error rejection from the auth probe", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.reject("codex probe reset");
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, baseConfigs(), makeMockLogger() as never);

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.error).toBe("codex probe reset");
  });
});

describe("RuntimeHealthCheck — exitCodeOnly error message falls back to stdout when stderr is empty", () => {
  it("includes stdout in the error when exitCodeOnly fails with no stderr", async () => {
    const execute = vi.fn().mockImplementation((options: ProcessSpawnOptions): Promise<ProcessResult> => {
      if (options.args.includes("--version")) return Promise.resolve(okResult("v1.0.0"));
      if (options.command === "claude-bin") return Promise.resolve(okResult('{"loggedIn": true}'));
      return Promise.resolve({ stdout: "permission denied on stdout", stderr: "", exitCode: 1, durationMs: 1, timedOut: false });
    });
    const healthCheck = new RuntimeHealthCheck(
      { execute } as never,
      baseConfigs({ codex: { exitCodeOnly: true, successPattern: undefined, probeStdin: undefined } }),
      makeMockLogger() as never,
    );

    const err = await healthCheck.runPreflight().catch((e) => e as PreflightError);
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.error).toContain("permission denied on stdout");
  });
});
