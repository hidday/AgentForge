import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult, ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function ok(stdout: string): ProcessResult {
  return { stdout, stderr: "", exitCode: 0, durationMs: 5, timedOut: false };
}

function failExit(code: number, stderr = "boom"): ProcessResult {
  return { stdout: "", stderr, exitCode: code, durationMs: 5, timedOut: false };
}

function timedOut(): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 1, durationMs: 9999, timedOut: true };
}

/** Always-passing configs for claude-code/codex, used so only the runtime under test matters. */
const PASSING_CONFIGS = {
  "claude-code": {
    command: "claude",
    versionArgs: ["--version"],
    probeArgs: ["auth", "status"],
    successPattern: '"loggedIn":\\s*true',
  },
  codex: {
    command: "codex",
    versionArgs: ["--version"],
    probeArgs: ["exec", "-"],
    probeStdin: "Respond with exactly: PONG",
  },
  cursor: {
    command: "agent",
    versionArgs: ["--version"],
    probeArgs: ["status"],
    exitCodeOnly: true,
  },
};

function key(options: ProcessSpawnOptions): string {
  return `${options.command}:${options.args.join(" ")}`;
}

function makeProcessRunner(responses: Record<string, ProcessResult | Error>) {
  return {
    execute: vi.fn(async (options: ProcessSpawnOptions) => {
      const resp = responses[key(options)];
      if (resp === undefined) {
        throw new Error(`no mock response configured for ${key(options)}`);
      }
      if (resp instanceof Error) throw resp;
      return resp;
    }),
  };
}

const PASSING_RESPONSES: Record<string, ProcessResult> = {
  "claude:--version": ok("1.2.3"),
  "claude:auth status": ok('{"loggedIn": true}'),
  "codex:--version": ok("codex 0.9.0"),
  "codex:exec -": ok("PONG"),
};

describe("RuntimeHealthCheck.getRequiredRuntimes", () => {
  it("returns the distinct runtimes used by the configured agent stages", () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({}) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );
    expect([...hc.getRequiredRuntimes()].sort()).toEqual(["claude-code", "codex"]);
  });
});

describe("RuntimeHealthCheck.getLastResult", () => {
  it("is undefined before any preflight has run, and holds the last result afterward", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner(PASSING_RESPONSES) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );
    expect(hc.getLastResult()).toBeUndefined();

    const result = await hc.runPreflight();
    expect(hc.getLastResult()).toBe(result);
  });
});

describe("RuntimeHealthCheck.buildRuntimeConfigs", () => {
  it("builds per-runtime probe configs matching each CLI's auth-check style", () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs(
      "claude",
      ["--base"],
      "codex",
      ["exec", "-"],
      "agent",
    );

    expect(configs["claude-code"]).toMatchObject({
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["auth", "status"],
    });
    expect(configs["claude-code"].successPattern).toBeDefined();

    expect(configs.codex).toMatchObject({
      command: "codex",
      versionArgs: ["--version"],
      probeArgs: ["exec", "-"],
      probeStdin: "Respond with exactly: PONG",
    });

    expect(configs.cursor).toMatchObject({
      command: "agent",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    });
  });
});

describe("RuntimeHealthCheck.runPreflight — happy path", () => {
  it("passes when every required runtime's binary and auth checks succeed", async () => {
    const logger = makeMockLogger();
    const hc = new RuntimeHealthCheck(
      makeProcessRunner(PASSING_RESPONSES) as never,
      PASSING_CONFIGS as never,
      logger as never,
    );

    const result = await hc.runPreflight();

    expect(result.ok).toBe(true);
    expect(result.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(result.skippedRuntimes).toEqual(["cursor"]);
    expect(result.totalDurationMs).toEqual(expect.any(Number));
    expect(result.results).toHaveLength(2);
    for (const r of result.results) {
      expect(r.binaryCheck.ok).toBe(true);
      expect(r.authCheck.ok).toBe(true);
    }
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalDurationMs: expect.any(Number) }),
      "Preflight passed: all agent runtimes are accessible and authenticated",
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("records the first line of version output, truncated to 100 chars, on binaryCheck", async () => {
    const longVersion = "v" + "9".repeat(150);
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:--version": ok(`${longVersion}\nextra line ignored`),
      }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    const result = await hc.runPreflight();
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.version).toHaveLength(100);
    expect(claude.binaryCheck.version).toBe(longVersion.slice(0, 100));
  });
});

describe("RuntimeHealthCheck.runPreflight — binaryCheck failure paths", () => {
  it("fails and skips the auth check when the binary exits non-zero", async () => {
    const logger = makeMockLogger();
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:--version": failExit(127, "command not found"),
      }) as never,
      PASSING_CONFIGS as never,
      logger as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);

    const result = hc.getLastResult()!;
    expect(result.ok).toBe(false);
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toContain("Exit code 127");
    expect(claude.binaryCheck.error).toContain("command not found");
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toBe("Skipped: binary check failed");
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failures: expect.arrayContaining([
          expect.objectContaining({ runtime: "claude-code" }),
        ]),
      }),
      "Preflight FAILED: one or more agent runtimes are not ready",
    );
  });

  it("reports a timeout error when the version probe times out", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({ ...PASSING_RESPONSES, "claude:--version": timedOut() }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const claude = hc.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toBe("Timed out after 5000ms");
  });

  it("catches a thrown error from processRunner.execute and reports it as a failed binary check", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:--version": new Error("ENOENT: spawn claude"),
      }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const claude = hc.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toBe("ENOENT: spawn claude");
  });
});

describe("RuntimeHealthCheck.runPreflight — authCheck: successPattern style", () => {
  it("passes when the pattern matches the probe output", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner(PASSING_RESPONSES) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );
    const result = await hc.runPreflight();
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(true);
  });

  it("fails with the unmatched-output snippet when the pattern does not match", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:auth status": ok('{"loggedIn": false}'),
      }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const claude = hc.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("expected pattern not found in output");
    expect(claude.authCheck.error).toContain('{"loggedIn": false}');
  });

  it("times out the auth probe independently of the binary check", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({ ...PASSING_RESPONSES, "claude:auth status": timedOut() }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const claude = hc.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(true);
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toBe("Auth probe timed out after 30000ms");
  });

  it("catches a thrown error from the auth probe", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:auth status": new Error("ECONNRESET"),
      }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const claude = hc.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toBe("ECONNRESET");
  });
});

describe("RuntimeHealthCheck.runPreflight — authCheck: exitCodeOnly style", () => {
  // exitCodeOnly is only wired to the "cursor" runtime in production, which is never
  // "required" by the current AGENT_STAGES config, so it is exercised here by assigning
  // that config shape to a runtime that IS required (claude-code). The branch under test
  // lives in RuntimeHealthCheck.checkAuth and is agnostic to which runtime key it's keyed under.
  const exitCodeOnlyConfigs = {
    ...PASSING_CONFIGS,
    "claude-code": {
      command: "claude",
      versionArgs: ["--version"],
      probeArgs: ["status"],
      exitCodeOnly: true,
    },
  };

  it("passes on exit code 0 alone, with no pattern required", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:status": ok("anything at all"),
      }) as never,
      exitCodeOnlyConfigs as never,
      makeMockLogger() as never,
    );

    const result = await hc.runPreflight();
    const claude = result.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(true);
  });

  it("fails on a non-zero exit code even if stdout looks fine", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "claude:status": failExit(3, "not logged in"),
      }) as never,
      exitCodeOnlyConfigs as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const claude = hc.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("Exit code 3");
    expect(claude.authCheck.error).toContain("not logged in");
  });
});

describe("RuntimeHealthCheck.runPreflight — authCheck: PONG fallback style", () => {
  it("passes on exit code 0 with a PONG response", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner(PASSING_RESPONSES) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );
    const result = await hc.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(true);
  });

  it("passes on a non-zero exit code as long as PONG is present in the output (boundary case)", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "codex:exec -": failExit(1, "PONG (with a trailing warning)"),
      }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );
    const result = await hc.runPreflight();
    const codex = result.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(true);
  });

  it("fails on a non-zero exit code with no PONG in the output", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({
        ...PASSING_RESPONSES,
        "codex:exec -": failExit(1, "connection refused"),
      }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const codex = hc.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(false);
    expect(codex.authCheck.error).toContain("Exit code 1");
    expect(codex.authCheck.error).toContain("connection refused");
  });

  it("fails on exit code 0 with no PONG in the output", async () => {
    const hc = new RuntimeHealthCheck(
      makeProcessRunner({ ...PASSING_RESPONSES, "codex:exec -": ok("hello there") }) as never,
      PASSING_CONFIGS as never,
      makeMockLogger() as never,
    );

    await expect(hc.runPreflight()).rejects.toThrow(PreflightError);
    const codex = hc.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(false);
    expect(codex.authCheck.error).toContain("did not return expected response");
  });
});
