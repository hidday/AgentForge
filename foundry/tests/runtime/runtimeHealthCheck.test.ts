import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function result(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: false, ...overrides };
}

const configs = RuntimeHealthCheck.buildRuntimeConfigs(
  "claude",
  [],
  "codex",
  ["exec", "-"],
  "cursor",
);

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds a successPattern-based config for claude-code", () => {
    expect(configs["claude-code"]).toMatchObject({
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
      successPattern: '"loggedIn":\\s*true',
    });
  });

  it("builds a stdin/PONG-based config for codex", () => {
    expect(configs.codex).toMatchObject({
      command: "codex",
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
    });
  });

  it("builds an exitCodeOnly config for cursor", () => {
    expect(configs.cursor).toMatchObject({
      command: "cursor",
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("derives required runtimes from AGENT_STAGES (claude-code and codex are used, cursor is not)", () => {
    const healthCheck = new RuntimeHealthCheck({ execute: vi.fn() } as never, configs, makeLogger() as never);
    const required = healthCheck.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("is undefined before any preflight has run", () => {
    const healthCheck = new RuntimeHealthCheck({ execute: vi.fn() } as never, configs, makeLogger() as never);
    expect(healthCheck.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  let execute: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    execute = vi.fn();
  });

  it("resolves ok:true and caches the result when every required runtime's binary and auth checks pass", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0\n" }));
      if (opts.args.includes("auth")) {
        return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      }
      // codex probe: PONG echoed back
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const logger = makeLogger();
    const healthCheck = new RuntimeHealthCheck(
      { execute } as never,
      configs,
      logger as never,
    );

    const preflight = await healthCheck.runPreflight();

    expect(preflight.ok).toBe(true);
    expect(preflight.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(preflight.skippedRuntimes).toEqual(["cursor"]);
    expect(preflight.results).toHaveLength(2);
    expect(healthCheck.getLastResult()).toBe(preflight);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtimes: expect.arrayContaining(["claude-code", "codex"]) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("throws PreflightError and logs failures when a binary check fails (non-zero exit), skipping the auth check", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version") && opts.command === "claude") {
        return Promise.resolve(result({ exitCode: 127, stderr: "command not found" }));
      }
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const logger = makeLogger();
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);

    const claudeResult = healthCheck
      .getLastResult()
      ?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.binaryCheck.ok).toBe(false);
    expect(claudeResult?.binaryCheck.error).toContain("Exit code 127");
    expect(claudeResult?.authCheck).toEqual({
      ok: false,
      durationMs: 0,
      error: "Skipped: binary check failed",
    });
    expect(logger.error).toHaveBeenCalled();
  });

  it("marks the binary check as failed on timeout", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version") && opts.command === "claude") {
        return Promise.resolve(result({ timedOut: true }));
      }
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const claudeResult = healthCheck
      .getLastResult()
      ?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.binaryCheck.ok).toBe(false);
    expect(claudeResult?.binaryCheck.error).toBe("Timed out after 5000ms");
  });

  it("marks the binary check as failed when execute() throws", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.command === "claude") return Promise.reject(new Error("ENOENT: spawn claude"));
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const claudeResult = healthCheck
      .getLastResult()
      ?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.binaryCheck.ok).toBe(false);
    expect(claudeResult?.binaryCheck.error).toBe("ENOENT: spawn claude");
  });

  it("fails the auth check when the successPattern does not match stdout", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth") && opts.command === "claude") {
        return Promise.resolve(result({ stdout: '{"loggedIn": false}' }));
      }
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const claudeResult = healthCheck
      .getLastResult()
      ?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.ok).toBe(false);
    expect(claudeResult?.authCheck.error).toContain("expected pattern not found");
  });

  it("fails the auth check when the probe times out", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth") && opts.command === "claude") {
        return Promise.resolve(result({ timedOut: true }));
      }
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const claudeResult = healthCheck
      .getLastResult()
      ?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.ok).toBe(false);
    expect(claudeResult?.authCheck.error).toContain("Auth probe timed out after 30000ms");
  });

  it("fails the codex (hasPong) auth check when the probe exits non-zero without PONG", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      // codex probe
      return Promise.resolve(result({ exitCode: 1, stderr: "boom" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const codexResult = healthCheck.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codexResult?.authCheck.ok).toBe(false);
    expect(codexResult?.authCheck.error).toContain("Exit code 1");
  });

  it("fails the codex (hasPong) auth check when exit code is 0 but PONG is missing", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "unexpected response" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const codexResult = healthCheck.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codexResult?.authCheck.ok).toBe(false);
    expect(codexResult?.authCheck.error).toContain("did not return expected response");
  });

  it("passes the codex auth check when PONG appears in output even with a non-zero exit code", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ exitCode: 1, stdout: "PONG", stderr: "warn" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const preflight = await healthCheck.runPreflight();
    const codexResult = preflight.results.find((r) => r.runtime === "codex");
    expect(codexResult?.authCheck.ok).toBe(true);
  });

  it("marks the auth check as failed when execute() throws", async () => {
    execute.mockImplementation((opts: ProcessSpawnOptions) => {
      if (opts.args.includes("--version")) return Promise.resolve(result({ stdout: "1.0.0" }));
      if (opts.args.includes("auth") && opts.command === "claude") {
        return Promise.reject(new Error("socket hang up"));
      }
      if (opts.args.includes("auth")) return Promise.resolve(result({ stdout: '{"loggedIn": true}' }));
      return Promise.resolve(result({ stdout: "PONG" }));
    });
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(healthCheck.runPreflight()).rejects.toThrow(PreflightError);
    const claudeResult = healthCheck
      .getLastResult()
      ?.results.find((r) => r.runtime === "claude-code");
    expect(claudeResult?.authCheck.ok).toBe(false);
    expect(claudeResult?.authCheck.error).toBe("socket hang up");
  });
});

describe("RuntimeHealthCheck exitCodeOnly auth branch (cursor)", () => {
  // cursor is never a required runtime today (see AGENT_STAGES), so this branch
  // can only be reached directly; it still ships real logic worth protecting.
  it("passes on exit code 0 regardless of output content", async () => {
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 0, stdout: "whatever" }));
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const authCheck = await (healthCheck as any).checkAuth(configs.cursor);
    expect(authCheck.ok).toBe(true);
  });

  it("fails on a non-zero exit code", async () => {
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 2, stderr: "not logged in" }));
    const healthCheck = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const authCheck = await (healthCheck as any).checkAuth(configs.cursor);
    expect(authCheck.ok).toBe(false);
    expect(authCheck.error).toContain("Exit code 2");
  });
});
