import { describe, it, expect, vi, beforeEach } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 1, timedOut: false, ...overrides };
}

function makeRunner() {
  return { execute: vi.fn() };
}

function configs(overrides: Partial<ReturnType<typeof RuntimeHealthCheck.buildRuntimeConfigs>> = {}) {
  return {
    ...RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor"),
    ...overrides,
  };
}

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds distinct configs for claude-code, codex, and cursor", () => {
    const built = RuntimeHealthCheck.buildRuntimeConfigs("claude", ["x"], "codex", ["exec"], "cursor");
    expect(built["claude-code"].command).toBe("claude");
    expect(built["claude-code"].successPattern).toBeTruthy();
    expect(built.codex.command).toBe("codex");
    expect(built.codex.probeStdin).toContain("PONG");
    expect(built.cursor.command).toBe("cursor");
    expect(built.cursor.exitCodeOnly).toBe(true);
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes / getLastResult", () => {
  it("derives required runtimes from AGENT_STAGES (claude-code and codex, not cursor)", () => {
    const health = new RuntimeHealthCheck(makeRunner() as never, configs(), makeLogger() as never);
    const required = health.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });

  it("returns undefined for getLastResult before any preflight has run", () => {
    const health = new RuntimeHealthCheck(makeRunner() as never, configs(), makeLogger() as never);
    expect(health.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight — success path", () => {
  let runner: ReturnType<typeof makeRunner>;
  let health: RuntimeHealthCheck;

  beforeEach(() => {
    runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version") {
        return makeResult({ stdout: "1.2.3\n" });
      }
      if (opts.command === "claude") {
        return makeResult({ stdout: '{"loggedIn": true}' });
      }
      if (opts.command === "codex") {
        return makeResult({ stdout: "PONG" });
      }
      return makeResult();
    });
    health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);
  });

  it("passes when both binary and auth checks succeed for every required runtime", async () => {
    const result = await health.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"].sort());
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.results).toHaveLength(2);
    for (const r of result.results) {
      expect(r.binaryCheck.ok).toBe(true);
      expect(r.authCheck.ok).toBe(true);
    }
    expect(health.getLastResult()).toBe(result);
  });

  it("truncates the version string from stdout to the first line", async () => {
    const result = await health.runPreflight();
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.version).toBe("1.2.3");
  });
});

describe("RuntimeHealthCheck.runPreflight — failure paths", () => {
  it("throws PreflightError and records the failing result when a binary check fails", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version" && opts.command === "claude") {
        return makeResult({ exitCode: 1, stderr: "not found" });
      }
      if (opts.args[0] === "--version") {
        return makeResult({ stdout: "1.0.0" });
      }
      if (opts.command === "codex") return makeResult({ stdout: "PONG" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);

    const last = health.getLastResult();
    expect(last?.ok).toBe(false);
    const claude = last?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toContain("Exit code 1");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toContain("Skipped: binary check failed");
  });

  it("reports a timed-out binary check", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version" && opts.command === "claude") {
        return makeResult({ timedOut: true });
      }
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "codex") return makeResult({ stdout: "PONG" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.error).toContain("Timed out");
  });

  it("reports a thrown error from the binary check (e.g. ENOENT) as a failed check", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.command === "claude") throw new Error("spawn claude ENOENT");
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "codex") return makeResult({ stdout: "PONG" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.binaryCheck.ok).toBe(false);
    expect(claude?.binaryCheck.error).toContain("ENOENT");
  });

  it("fails auth when the successPattern does not match stdout", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return makeResult({ stdout: '{"loggedIn": false}' });
      if (opts.command === "codex") return makeResult({ stdout: "PONG" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.ok).toBe(false);
    expect(claude?.authCheck.error).toContain("expected pattern not found");
  });

  it("times out the auth probe and reports a descriptive error", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return makeResult({ timedOut: true });
      if (opts.command === "codex") return makeResult({ stdout: "PONG" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const claude = health.getLastResult()?.results.find((r) => r.runtime === "claude-code");
    expect(claude?.authCheck.error).toContain("Auth probe timed out");
  });

  // cursor is currently not a required runtime per AGENT_STAGES (only probed
  // when skipped), so its exitCodeOnly auth branch is exercised directly
  // against the private checkAuth method rather than through runPreflight().
  it("exitCodeOnly auth check passes on exit code 0 and fails on non-zero exit", async () => {
    const runner = makeRunner();
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);
    const cursorConfig = configs().cursor;
    const checkAuth = (
      health as unknown as {
        checkAuth: (c: typeof cursorConfig) => Promise<{ ok: boolean; error?: string }>;
      }
    ).checkAuth.bind(health);

    runner.execute.mockResolvedValueOnce(makeResult({ exitCode: 0, stdout: "ready" }));
    const ok = await checkAuth(cursorConfig);
    expect(ok.ok).toBe(true);

    runner.execute.mockResolvedValueOnce(makeResult({ exitCode: 1, stderr: "not logged in" }));
    const failed = await checkAuth(cursorConfig);
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain("not logged in");
  });

  it("fails auth when exit code is non-zero and output has no pong for a PONG-pattern runtime", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return makeResult({ stdout: '{"loggedIn": true}' });
      if (opts.command === "codex") return makeResult({ exitCode: 1, stderr: "auth expired" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("Exit code 1");
  });

  it("fails auth when exit code is 0 but no pong-like response was returned", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return makeResult({ stdout: '{"loggedIn": true}' });
      if (opts.command === "codex") return makeResult({ exitCode: 0, stdout: "unexpected reply" });
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("did not return expected response");
  });

  it("reports a thrown error from the auth check as a failed check", async () => {
    const runner = makeRunner();
    runner.execute.mockImplementation(async (opts: ProcessSpawnOptions) => {
      if (opts.args[0] === "--version") return makeResult({ stdout: "1.0.0" });
      if (opts.command === "claude") return makeResult({ stdout: '{"loggedIn": true}' });
      if (opts.command === "codex") throw new Error("socket hang up");
      return makeResult();
    });
    const health = new RuntimeHealthCheck(runner as never, configs(), makeLogger() as never);

    await expect(health.runPreflight()).rejects.toThrow(PreflightError);
    const codex = health.getLastResult()?.results.find((r) => r.runtime === "codex");
    expect(codex?.authCheck.ok).toBe(false);
    expect(codex?.authCheck.error).toContain("socket hang up");
  });
});
