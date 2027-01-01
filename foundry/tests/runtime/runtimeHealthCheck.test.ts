import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { AgentRuntime } from "../../src/domain/types.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeConfigs() {
  return RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor-agent");
}

function okResult(stdout = "1.0.0", stderr = "") {
  return { stdout, stderr, exitCode: 0, durationMs: 5, timedOut: false };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds a config per runtime with the given commands", () => {
    const configs = makeConfigs();
    expect(configs["claude-code"].command).toBe("claude");
    expect(configs.codex.command).toBe("codex");
    expect(configs.cursor.command).toBe("cursor-agent");
    expect(configs.codex.probeArgs).toEqual(["exec"]);
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("returns the set of runtimes used by any agent stage", () => {
    const check = new RuntimeHealthCheck({} as never, makeConfigs(), makeLogger() as never);
    const required = check.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("is undefined before any preflight has run", () => {
    const check = new RuntimeHealthCheck({} as never, makeConfigs(), makeLogger() as never);
    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  it("resolves ok=true and caches the result when every required runtime passes binary+auth checks", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { args: string[] }) => {
      if (opts.args.includes("--version")) return okResult("1.2.3");
      if (opts.args.includes("status")) return okResult('{"loggedIn": true}');
      return okResult("PONG");
    });
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, makeConfigs(), makeLogger() as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(result.requiredRuntimes.length);
    expect(check.getLastResult()).toBe(result);
  });

  it("throws PreflightError carrying the failure details when a binary check fails", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args.includes("--version")) {
        return { stdout: "", stderr: "not found", exitCode: 127, durationMs: 1, timedOut: false };
      }
      if (opts.args.includes("status")) return okResult('{"loggedIn": true}');
      return okResult("PONG");
    });
    const processRunner = { execute };
    const logger = makeLogger();
    const check = new RuntimeHealthCheck(processRunner as never, makeConfigs(), logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    expect(logger.error).toHaveBeenCalled();

    try {
      await check.runPreflight();
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PreflightError);
      expect((err as PreflightError).result.ok).toBe(false);
      const claudeResult = (err as PreflightError).result.results.find(
        (r) => r.runtime === "claude-code",
      );
      expect(claudeResult?.binaryCheck.ok).toBe(false);
      // Binary check failure short-circuits the auth check.
      expect(claudeResult?.authCheck.ok).toBe(false);
      expect(claudeResult?.authCheck.error).toContain("Skipped");
    }
  });

  it("skips runtimes not required by any agent stage", async () => {
    const execute = vi.fn().mockResolvedValue(okResult());
    const processRunner = { execute };
    const check = new RuntimeHealthCheck(processRunner as never, makeConfigs(), makeLogger() as never);

    const result = await check.runPreflight().catch((e) => (e as PreflightError).result);

    expect(result.requiredRuntimes).not.toContain("cursor" as AgentRuntime);
    expect(result.skippedRuntimes).toContain("cursor");
  });
});

describe("RuntimeHealthCheck auth check variants (via runPreflight)", () => {
  let logger: ReturnType<typeof makeLogger>;

  beforeEach(() => {
    logger = makeLogger();
  });

  function buildWithExecute(execute: ReturnType<typeof vi.fn>) {
    return new RuntimeHealthCheck({ execute } as never, makeConfigs(), logger as never);
  }

  it("fails auth when successPattern does not match output", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult();
      if (opts.command === "claude") return okResult('{"loggedIn": false}');
      return okResult("PONG");
    });
    const check = buildWithExecute(execute);

    const err = await check.runPreflight().catch((e: unknown) => e as PreflightError);
    expect(err).toBeInstanceOf(PreflightError);
    const claude = (err as PreflightError).result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toContain("expected pattern not found");
  });

  it("passes exitCodeOnly auth check on exit 0 regardless of output content", async () => {
    // No current agent stage requires the "cursor" runtime, so its exitCodeOnly
    // config path can't be reached through runPreflight(). Exercise the
    // private checkAuth directly to cover this otherwise-dead branch.
    const execute = vi.fn().mockResolvedValue(okResult("irrelevant output"));
    const check = buildWithExecute(execute) as unknown as {
      checkAuth: (config: { exitCodeOnly?: boolean; probeArgs: string[]; command: string }) => Promise<{ ok: boolean }>;
    };
    const cursorConfig = makeConfigs().cursor;

    const result = await check.checkAuth(cursorConfig);

    expect(result.ok).toBe(true);
  });

  it("fails exitCodeOnly auth check on a non-zero exit code", async () => {
    const execute = vi.fn().mockResolvedValue({ stdout: "", stderr: "denied", exitCode: 1, durationMs: 1, timedOut: false });
    const check = buildWithExecute(execute) as unknown as {
      checkAuth: (config: { exitCodeOnly?: boolean; probeArgs: string[]; command: string }) => Promise<{ ok: boolean; error?: string }>;
    };
    const cursorConfig = makeConfigs().cursor;

    const result = await check.checkAuth(cursorConfig);

    expect(result.ok).toBe(false);
    expect(result.error).toContain("Exit code 1");
  });

  it("fails codex's PONG-based auth check when exit code is non-zero and no PONG present", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult();
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return { stdout: "", stderr: "boom", exitCode: 1, durationMs: 1, timedOut: false };
    });
    const check = buildWithExecute(execute);

    const err = (await check.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("Exit code 1");
  });

  it("fails codex's PONG-based auth check when exit code is 0 but no PONG is present", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult();
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return okResult("some unrelated chatty response");
    });
    const check = buildWithExecute(execute);

    const err = (await check.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const codex = err.result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("did not return expected response");
  });

  it("passes codex's PONG-based auth check when PONG is present even with non-zero exit", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult();
      if (opts.command === "claude") return okResult('{"loggedIn": true}');
      return { stdout: "PONG", stderr: "", exitCode: 1, durationMs: 1, timedOut: false };
    });
    const check = buildWithExecute(execute);

    const result = await check.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(true);
  });

  it("treats a timed-out binary check as a failure with a descriptive error", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args.includes("--version")) {
        return { stdout: "", stderr: "", exitCode: 1, durationMs: 5000, timedOut: true };
      }
      if (opts.args.includes("status")) return okResult('{"loggedIn": true}');
      return okResult("PONG");
    });
    const check = buildWithExecute(execute);

    const err = (await check.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toContain("Timed out");
  });

  it("treats a timed-out auth check as a failure with a descriptive error", async () => {
    const execute = vi.fn().mockImplementation(async (opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return okResult();
      if (opts.command === "claude") return { stdout: "", stderr: "", exitCode: 1, durationMs: 1, timedOut: true };
      return okResult("PONG");
    });
    const check = buildWithExecute(execute);

    const err = (await check.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toContain("timed out");
  });

  it("captures thrown errors from the process runner as failed checks", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("spawn failed"));
    const check = buildWithExecute(execute);

    const err = (await check.runPreflight().catch((e: unknown) => e)) as PreflightError;
    const claude = err.result.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toBe("spawn failed");
  });
});
