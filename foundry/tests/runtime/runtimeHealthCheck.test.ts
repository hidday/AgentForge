import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeProcessRunner() {
  return { execute: vi.fn() };
}

function okResult(stdout: string, overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout, stderr: "", exitCode: 0, durationMs: 10, timedOut: false, ...overrides };
}

function failResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "boom", exitCode: 1, durationMs: 10, timedOut: false, ...overrides };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds configs for all three runtimes with the given commands", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      ["--base"],
      "codex",
      ["exec", "-"],
      "agent",
    );

    expect(configs["claude-code"].command).toBe("claude");
    expect(configs["claude-code"].probeArgs).toEqual(["auth", "status"]);
    expect(configs.codex.command).toBe("codex");
    expect(configs.codex.probeArgs).toEqual(["exec", "-"]);
    expect(configs.codex.probeStdin).toBe("Respond with exactly: PONG");
    expect(configs.cursor.command).toBe("agent");
    expect(configs.cursor.exitCodeOnly).toBe(true);
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("returns the distinct set of runtimes used across all AGENT_STAGES", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const check = new RuntimeHealthCheck(makeProcessRunner() as never, configs, makeLogger() as never);

    const required = check.getRequiredRuntimes();

    // AGENT_STAGES only uses claude-code and codex; cursor is unused today.
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("returns undefined before runPreflight has ever run", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const check = new RuntimeHealthCheck(makeProcessRunner() as never, configs, makeLogger() as never);

    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  it("passes when binary and auth checks succeed for all required runtimes", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.args.includes("status")) return okResult('{"loggedIn": true}');
      return okResult("PONG");
    });
    const logger = makeLogger();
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

  it("throws PreflightError and logs failures when any runtime fails", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude") return okResult("1.0.0");
      if (opts.command === "codex" && opts.args.includes("--version")) return failResult();
      return okResult("PONG");
    });
    const logger = makeLogger();
    const check = new RuntimeHealthCheck(processRunner as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([expect.objectContaining({ runtime: "codex" })]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });

  it("stores the failed result on getLastResult even though runPreflight rejects", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const processRunner = makeProcessRunner();
    processRunner.execute.mockResolvedValue(failResult());
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    expect(check.getLastResult()?.ok).toBe(false);
  });

  it("skips the auth check and marks it failed when the binary check itself fails", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return failResult({ stderr: "not found" });
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    try {
      await check.runPreflight();
      throw new Error("expected rejection");
    } catch (err) {
      expect(err).toBeInstanceOf(PreflightError);
    }
    const last = check.getLastResult()!;
    for (const r of last.results) {
      expect(r.binaryCheck.ok).toBe(false);
      expect(r.authCheck.ok).toBe(false);
      expect(r.authCheck.error).toBe("Skipped: binary check failed");
    }
  });
});

describe("RuntimeHealthCheck binary check boundary conditions", () => {
  const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");

  it("marks binary check failed when the process times out", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        return { stdout: "", stderr: "", exitCode: 1, durationMs: 5000, timedOut: true };
      }
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toContain("Timed out after");
  });

  it("marks binary check failed when the executor throws", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) throw new Error("spawn ENOENT");
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toBe("spawn ENOENT");
  });

  it("stringifies a non-Error value thrown during the binary check", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { args: string[] }) => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      if (opts.args.includes("--version")) throw "raw string failure";
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.error).toBe("raw string failure");
  });

  it("extracts only the first line of stdout as the version, truncated to 100 chars", async () => {
    const longVersion = "v1.2.3 " + "x".repeat(200) + "\nsecond line";
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult(longVersion);
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.version).toHaveLength(100);
    expect(claude.binaryCheck.version).not.toContain("\n");
  });
});

describe("RuntimeHealthCheck auth check: successPattern (claude-code)", () => {
  const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");

  it("passes when the success pattern matches stdout", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(true);
  });

  it("fails when the success pattern does not match stdout or stderr", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": false}');
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("expected pattern not found");
  });

  it("fails with a timeout error when the auth probe times out", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") {
        return { stdout: "", stderr: "", exitCode: 1, durationMs: 1, timedOut: true };
      }
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.error).toContain("Auth probe timed out");
  });

  it("marks auth check failed when the probe throws", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") throw new Error("ECONNRESET");
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toBe("ECONNRESET");
  });

  it("stringifies a non-Error value thrown during the auth check", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      if (opts.command === "claude") throw "raw auth failure";
      return okResult("PONG");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const claude = last.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.error).toBe("raw auth failure");
  });
});

describe("RuntimeHealthCheck auth check: PONG pattern (codex)", () => {
  const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");

  it("passes when output contains 'pong' (case-insensitive) with exit code 0", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return okResult("PONG received");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(true);
  });

  it("passes when exit code is non-zero but output still contains pong", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return okResult("pong", { exitCode: 1 });
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const result = await check.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(true);
  });

  it("fails when exit code is non-zero and output has no pong", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return failResult();
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const codex = last.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(false);
    expect(codex.authCheck.error).toContain("Exit code 1");
  });

  it("fails when exit code is 0 but output has no pong", async () => {
    const processRunner = makeProcessRunner();
    processRunner.execute.mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.0.0");
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return okResult("nothing useful");
    });
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const last = check.getLastResult()!;
    const codex = last.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(false);
    expect(codex.authCheck.error).toContain("did not return expected response");
  });
});
