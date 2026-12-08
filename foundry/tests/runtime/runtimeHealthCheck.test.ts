import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function makeProcessRunner() {
  return { execute: vi.fn() };
}

function okResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return {
    stdout: "",
    stderr: "",
    exitCode: 0,
    durationMs: 10,
    timedOut: false,
    ...overrides,
  };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds configs for all three runtimes with their distinct auth-check strategies", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      [],
      "codex",
      ["exec"],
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
      probeArgs: ["exec"],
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
  it("derives the required runtime set from AGENT_STAGES (claude-code and codex, not cursor)", () => {
    const svc = new RuntimeHealthCheck(
      makeProcessRunner() as never,
      RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor"),
      makeLogger() as never,
    );

    const required = svc.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("is undefined before runPreflight has ever run, and holds the latest result after", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async ({ args }: { args: string[] }) => {
      if (args.includes("--version")) return okResult({ stdout: "1.0.0" });
      if (args.includes("auth")) return okResult({ stdout: '{"loggedIn": true}' });
      return okResult({ stdout: "pong" });
    });
    const svc = new RuntimeHealthCheck(
      processRunner as never,
      RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor"),
      makeLogger() as never,
    );

    expect(svc.getLastResult()).toBeUndefined();

    const result = await svc.runPreflight();

    expect(svc.getLastResult()).toBe(result);
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  it("resolves ok:true when every required runtime passes both binary and auth checks", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async ({ command, args }) => {
      if (args.includes("--version")) {
        return okResult({ stdout: `${command} version 1.2.3\n` });
      }
      if (args.includes("auth")) {
        return okResult({ stdout: '{"loggedIn": true}' });
      }
      // codex probe via stdin
      return okResult({ stdout: "pong" });
    });
    const logger = makeLogger();
    const svc = new RuntimeHealthCheck(
      processRunner as never,
      RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor"),
      logger as never,
    );

    const result = await svc.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"].sort());
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    expect(result.totalDurationMs).toBeGreaterThanOrEqual(0);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("throws PreflightError with per-runtime failure details when a binary check fails", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async ({ command, args }) => {
      if (command === "claude" && args.includes("--version")) {
        return okResult({ exitCode: 127, stderr: "command not found" });
      }
      if (args.includes("--version")) {
        return okResult({ stdout: "codex 1.0.0" });
      }
      return okResult({ stdout: "pong" });
    });
    const logger = makeLogger();
    const svc = new RuntimeHealthCheck(
      processRunner as never,
      RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor"),
      logger as never,
    );

    await expect(svc.runPreflight()).rejects.toThrow(PreflightError);

    try {
      await svc.runPreflight();
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PreflightError);
      const preflightErr = err as PreflightError;
      expect(preflightErr.result.ok).toBe(false);
      const claudeResult = preflightErr.result.results.find((r) => r.runtime === "claude-code");
      expect(claudeResult?.binaryCheck.ok).toBe(false);
      expect(claudeResult?.authCheck.ok).toBe(false);
      expect(claudeResult?.authCheck.error).toBe("Skipped: binary check failed");
    }
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([
          expect.objectContaining({ runtime: "claude-code" }),
        ]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });

  it("throws PreflightError when binary check passes but auth check fails", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async ({ args }) => {
      if (args.includes("--version")) {
        return okResult({ stdout: "v1" });
      }
      if (args.includes("auth")) {
        return okResult({ stdout: '{"loggedIn": false}' });
      }
      return okResult({ stdout: "pong" });
    });
    const svc = new RuntimeHealthCheck(
      processRunner as never,
      RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor"),
      makeLogger() as never,
    );

    await expect(svc.runPreflight()).rejects.toThrow(/Preflight failed for runtimes: claude-code/);
  });
});

describe("RuntimeHealthCheck private checkBinary branches (via bracket access)", () => {
  let processRunner: ReturnType<typeof makeProcessRunner>;
  let svc: RuntimeHealthCheck;

  beforeEach(() => {
    processRunner = makeProcessRunner();
    svc = new RuntimeHealthCheck(
      processRunner as never,
      RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "cursor"),
      makeLogger() as never,
    );
  });

  const config = {
    command: "claude",
    versionArgs: ["--version"],
    probeArgs: ["auth", "status"],
  };

  it("reports ok:false with a timeout message when the version probe times out", async () => {
    processRunner.execute.mockResolvedValue(okResult({ timedOut: true }));
    const check = await (svc as never as { checkBinary: (c: unknown) => Promise<{ ok: boolean; error?: string }> })
      .checkBinary(config);
    expect(check.ok).toBe(false);
    expect(check.error).toMatch(/Timed out after/);
  });

  it("reports ok:false with the exit code and stderr when the version probe exits non-zero", async () => {
    processRunner.execute.mockResolvedValue(
      okResult({ exitCode: 1, stderr: "no such binary" }),
    );
    const check = await (svc as never as { checkBinary: (c: unknown) => Promise<{ ok: boolean; error?: string }> })
      .checkBinary(config);
    expect(check.ok).toBe(false);
    expect(check.error).toContain("Exit code 1");
    expect(check.error).toContain("no such binary");
  });

  it("reports ok:true with the trimmed first line of stdout as the version", async () => {
    processRunner.execute.mockResolvedValue(okResult({ stdout: "claude 2.0.1\nextra junk" }));
    const check = await (svc as never as { checkBinary: (c: unknown) => Promise<{ ok: boolean; version?: string }> })
      .checkBinary(config);
    expect(check.ok).toBe(true);
    expect(check.version).toBe("claude 2.0.1");
  });

  it("reports ok:false with the error message when execute() rejects", async () => {
    processRunner.execute.mockRejectedValue(new Error("ECONNREFUSED"));
    const check = await (svc as never as { checkBinary: (c: unknown) => Promise<{ ok: boolean; error?: string }> })
      .checkBinary(config);
    expect(check.ok).toBe(false);
    expect(check.error).toBe("ECONNREFUSED");
  });

  it("stringifies a non-Error throw from execute()", async () => {
    processRunner.execute.mockRejectedValue("boom");
    const check = await (svc as never as { checkBinary: (c: unknown) => Promise<{ ok: boolean; error?: string }> })
      .checkBinary(config);
    expect(check.ok).toBe(false);
    expect(check.error).toBe("boom");
  });
});

describe("RuntimeHealthCheck private checkAuth branches (via bracket access)", () => {
  let processRunner: ReturnType<typeof makeProcessRunner>;
  let svc: RuntimeHealthCheck;
  let configs: ReturnType<typeof RuntimeHealthCheck.buildRuntimeConfigs>;

  type CheckAuthFn = (c: unknown) => Promise<{ ok: boolean; error?: string }>;
  function checkAuth(cfg: unknown): Promise<{ ok: boolean; error?: string }> {
    return (svc as never as { checkAuth: CheckAuthFn }).checkAuth(cfg);
  }

  beforeEach(() => {
    processRunner = makeProcessRunner();
    configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor");
    svc = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);
  });

  it("successPattern: passes when the pattern matches stdout+stderr", async () => {
    processRunner.execute.mockResolvedValue(okResult({ stdout: '{"loggedIn": true}' }));
    const result = await checkAuth(configs["claude-code"]);
    expect(result.ok).toBe(true);
  });

  it("successPattern: fails with a descriptive error when the pattern does not match", async () => {
    processRunner.execute.mockResolvedValue(okResult({ stdout: '{"loggedIn": false}' }));
    const result = await checkAuth(configs["claude-code"]);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/expected pattern not found/);
  });

  it("exitCodeOnly: passes on exit code 0 regardless of output", async () => {
    processRunner.execute.mockResolvedValue(okResult({ exitCode: 0, stdout: "whatever" }));
    const result = await checkAuth(configs.cursor);
    expect(result.ok).toBe(true);
  });

  it("exitCodeOnly: fails with exit code and stderr/stdout detail on non-zero exit", async () => {
    processRunner.execute.mockResolvedValue(
      okResult({ exitCode: 3, stderr: "", stdout: "not logged in" }),
    );
    const result = await checkAuth(configs.cursor);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Exit code 3");
    expect(result.error).toContain("not logged in");
  });

  it("pong-style probe: passes when exit code is 0 and output contains pong", async () => {
    processRunner.execute.mockResolvedValue(okResult({ exitCode: 0, stdout: "PONG" }));
    const result = await checkAuth(configs.codex);
    expect(result.ok).toBe(true);
  });

  it("pong-style probe: passes even on non-zero exit code as long as pong is present", async () => {
    processRunner.execute.mockResolvedValue(okResult({ exitCode: 1, stderr: "pong", stdout: "" }));
    const result = await checkAuth(configs.codex);
    expect(result.ok).toBe(true);
  });

  it("pong-style probe: fails on non-zero exit code with no pong present", async () => {
    processRunner.execute.mockResolvedValue(
      okResult({ exitCode: 1, stderr: "fatal error", stdout: "" }),
    );
    const result = await checkAuth(configs.codex);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("Exit code 1");
  });

  it("pong-style probe: fails on exit code 0 with no pong in the output", async () => {
    processRunner.execute.mockResolvedValue(okResult({ exitCode: 0, stdout: "nothing useful" }));
    const result = await checkAuth(configs.codex);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/did not return expected response/);
  });

  it("reports ok:false with a timeout message when the auth probe times out", async () => {
    processRunner.execute.mockResolvedValue(okResult({ timedOut: true }));
    const result = await checkAuth(configs["claude-code"]);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/Auth probe timed out after/);
  });

  it("reports ok:false with the error message when execute() rejects", async () => {
    processRunner.execute.mockRejectedValue(new Error("spawn EPERM"));
    const result = await checkAuth(configs["claude-code"]);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("spawn EPERM");
  });

  it("stringifies a non-Error throw from execute()", async () => {
    processRunner.execute.mockRejectedValue("kaboom");
    const result = await checkAuth(configs["claude-code"]);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("kaboom");
  });
});
