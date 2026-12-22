import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 5, timedOut: false, ...overrides };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds a config entry for each of claude-code, codex, and cursor", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      ["--print"],
      "codex",
      ["exec", "-"],
      "agent",
    );
    expect(configs["claude-code"].command).toBe("claude");
    expect(configs["claude-code"].successPattern).toBeDefined();
    expect(configs.codex.command).toBe("codex");
    expect(configs.codex.probeStdin).toBeDefined();
    expect(configs.cursor.command).toBe("agent");
    expect(configs.cursor.exitCodeOnly).toBe(true);
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("returns only the runtimes actually used by a defined agent stage (claude-code, codex), skipping cursor", () => {
    const processRunner = { execute: vi.fn() };
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);

    const required = check.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("returns undefined before any preflight has run", () => {
    const processRunner = { execute: vi.fn().mockResolvedValue(makeResult()) };
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const check = new RuntimeHealthCheck(processRunner as never, configs, makeLogger() as never);
    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight", () => {
  let logger: ReturnType<typeof makeLogger>;
  let configs: ReturnType<typeof RuntimeHealthCheck.buildRuntimeConfigs>;

  beforeEach(() => {
    logger = makeLogger();
    configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
  });

  it("resolves ok:true when every required runtime's binary and auth checks pass", async () => {
    const execute = vi.fn().mockImplementation((opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        return Promise.resolve(makeResult({ stdout: "v1.2.3\n" }));
      }
      if (opts.args.includes("status")) {
        return Promise.resolve(makeResult({ stdout: '{"loggedIn": true}' }));
      }
      return Promise.resolve(makeResult({ stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    const result = await check.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    expect(check.getLastResult()).toBe(result);
    expect(logger.info).toHaveBeenCalledWith(
      expect.anything(),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
  });

  it("throws PreflightError (not a generic Error) when a binary check fails, and skips the auth check for that runtime", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.command === "claude" && opts.args.includes("--version")) {
        return Promise.resolve(makeResult({ exitCode: 127, stderr: "command not found" }));
      }
      if (opts.args.includes("--version")) {
        return Promise.resolve(makeResult({ stdout: "v1\n" }));
      }
      return Promise.resolve(makeResult({ stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);

    const claudeResult = check
      .getLastResult()!
      .results.find((r) => r.runtime === "claude-code")!;
    expect(claudeResult.binaryCheck.ok).toBe(false);
    expect(claudeResult.binaryCheck.error).toContain("Exit code 127");
    expect(claudeResult.authCheck.ok).toBe(false);
    expect(claudeResult.authCheck.error).toContain("Skipped");
    expect(logger.error).toHaveBeenCalled();
  });

  it("marks binary check failed when the version probe times out", async () => {
    const execute = vi.fn().mockImplementation((opts: { args: string[] }) => {
      if (opts.args.includes("--version")) {
        return Promise.resolve(makeResult({ timedOut: true }));
      }
      return Promise.resolve(makeResult({ stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results[0]!;
    expect(r.binaryCheck.ok).toBe(false);
    expect(r.binaryCheck.error).toContain("Timed out");
  });

  it("marks binary check failed when the version probe process throws", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("ENOENT: spawn failed"));
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results[0]!;
    expect(r.binaryCheck.ok).toBe(false);
    expect(r.binaryCheck.error).toBe("ENOENT: spawn failed");
  });

  it("fails the claude-code auth check when the successPattern regex does not match output", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return Promise.resolve(makeResult({ stdout: "v1\n" }));
      if (opts.command === "claude") {
        return Promise.resolve(makeResult({ stdout: '{"loggedIn": false}' }));
      }
      return Promise.resolve(makeResult({ stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results.find((x) => x.runtime === "claude-code")!;
    expect(r.authCheck.ok).toBe(false);
    expect(r.authCheck.error).toContain("expected pattern not found");
  });

  it("fails an exitCodeOnly (cursor-style) auth check on non-zero exit code", async () => {
    // cursor is never a "required" runtime under the current AGENT_STAGES, so its
    // exitCodeOnly auth-check branch can't be reached via runPreflight; exercise the
    // private checkAuth method directly since the branch still needs coverage.
    const execute = vi.fn().mockResolvedValue(makeResult({ exitCode: 1, stderr: "not logged in" }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const authCheck = await (
      check as unknown as {
        checkAuth: (c: { exitCodeOnly: boolean; probeArgs: string[] }) => Promise<{
          ok: boolean;
          error?: string;
        }>;
      }
    ).checkAuth({ exitCodeOnly: true, probeArgs: ["status"] });

    expect(authCheck.ok).toBe(false);
    expect(authCheck.error).toContain("Exit code 1");
  });

  it("passes an exitCodeOnly (cursor-style) auth check on exit code 0", async () => {
    const execute = vi.fn().mockResolvedValue(makeResult({ exitCode: 0 }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const authCheck = await (
      check as unknown as {
        checkAuth: (c: { exitCodeOnly: boolean; probeArgs: string[] }) => Promise<{
          ok: boolean;
        }>;
      }
    ).checkAuth({ exitCodeOnly: true, probeArgs: ["status"] });

    expect(authCheck.ok).toBe(true);
  });

  it("fails the codex-style PONG auth check when exit code is non-zero and no 'pong' appears in output", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return Promise.resolve(makeResult({ stdout: "v1\n" }));
      if (opts.command === "codex") {
        return Promise.resolve(makeResult({ exitCode: 1, stderr: "rate limited" }));
      }
      return Promise.resolve(makeResult({ stdout: '{"loggedIn": true}' }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results.find((x) => x.runtime === "codex")!;
    expect(r.authCheck.ok).toBe(false);
    expect(r.authCheck.error).toContain("Exit code 1");
  });

  it("passes the codex-style PONG auth check on exit code 0 even without an explicit success pattern, when 'pong' appears", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return Promise.resolve(makeResult({ stdout: "v1\n" }));
      if (opts.command === "codex") return Promise.resolve(makeResult({ stdout: "pong!" }));
      return Promise.resolve(makeResult({ stdout: '{"loggedIn": true}' }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);
    const result = await check.runPreflight();
    expect(result.ok).toBe(true);
  });

  it("fails the PONG auth check when exit code is 0 but no 'pong' text is present in the output", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return Promise.resolve(makeResult({ stdout: "v1\n" }));
      if (opts.command === "codex") return Promise.resolve(makeResult({ stdout: "unexpected" }));
      return Promise.resolve(makeResult({ stdout: '{"loggedIn": true}' }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results.find((x) => x.runtime === "codex")!;
    expect(r.authCheck.error).toContain("did not return expected response");
  });

  it("marks auth check failed (not thrown) when the auth probe times out", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return Promise.resolve(makeResult({ stdout: "v1\n" }));
      if (opts.command === "claude") return Promise.resolve(makeResult({ timedOut: true }));
      return Promise.resolve(makeResult({ stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results.find((x) => x.runtime === "claude-code")!;
    expect(r.authCheck.ok).toBe(false);
    expect(r.authCheck.error).toContain("Auth probe timed out");
  });

  it("marks auth check failed when the auth probe process throws", async () => {
    const execute = vi.fn().mockImplementation((opts: { command: string; args: string[] }) => {
      if (opts.args.includes("--version")) return Promise.resolve(makeResult({ stdout: "v1\n" }));
      if (opts.command === "claude") return Promise.reject(new Error("socket hang up"));
      return Promise.resolve(makeResult({ stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const r = check.getLastResult()!.results.find((x) => x.runtime === "claude-code")!;
    expect(r.authCheck.error).toBe("socket hang up");
  });

  it("includes the preflight result on the thrown PreflightError so callers can inspect failures", async () => {
    const execute = vi.fn().mockResolvedValue(makeResult({ exitCode: 1 }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    try {
      await check.runPreflight();
      expect.fail("expected runPreflight to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(PreflightError);
      expect((err as PreflightError).result.ok).toBe(false);
      expect((err as PreflightError).message).toContain("Preflight failed for runtimes");
    }
  });
});
