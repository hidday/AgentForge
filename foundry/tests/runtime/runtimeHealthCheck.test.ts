import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import { PreflightError } from "../../src/utils/errors.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function result(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 5, timedOut: false, ...overrides };
}

const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", ["exec"], "cursor-agent");

describe("RuntimeHealthCheck.buildRuntimeConfigs()", () => {
  it("builds a successPattern-based auth probe for claude-code", () => {
    expect(configs["claude-code"].command).toBe("claude");
    expect(configs["claude-code"].probeArgs).toEqual(["auth", "status"]);
    expect(configs["claude-code"].successPattern).toBeDefined();
  });

  it("builds a stdin-based PONG probe for codex", () => {
    expect(configs.codex.command).toBe("codex");
    expect(configs.codex.probeStdin).toBe("Respond with exactly: PONG");
  });

  it("builds an exitCodeOnly probe for cursor", () => {
    expect(configs.cursor.command).toBe("cursor-agent");
    expect(configs.cursor.exitCodeOnly).toBe(true);
  });
});

describe("RuntimeHealthCheck.getRequiredRuntimes()", () => {
  it("returns the de-duplicated set of runtimes used by AGENT_STAGES (claude-code and codex, no cursor)", () => {
    const check = new RuntimeHealthCheck({ execute: vi.fn() } as never, configs, makeLogger() as never);
    const required = check.getRequiredRuntimes();
    expect(required.has("claude-code")).toBe(true);
    expect(required.has("codex")).toBe(true);
    expect(required.has("cursor")).toBe(false);
  });
});

describe("RuntimeHealthCheck.getLastResult()", () => {
  it("is undefined before runPreflight() has ever run", () => {
    const check = new RuntimeHealthCheck({ execute: vi.fn() } as never, configs, makeLogger() as never);
    expect(check.getLastResult()).toBeUndefined();
  });
});

describe("RuntimeHealthCheck.runPreflight() — binary check failures", () => {
  it("skips the auth check and reports failure when the binary version check times out", async () => {
    const execute = vi.fn().mockResolvedValue(result({ timedOut: true }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);

    const last = check.getLastResult();
    expect(last!.ok).toBe(false);
    const claude = last!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toContain("Timed out");
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("Skipped");
  });

  it("reports failure with the exit code and stderr when the binary check exits non-zero", async () => {
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 127, stderr: "command not found" }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.error).toContain("Exit code 127");
    expect(claude.binaryCheck.error).toContain("command not found");
  });

  it("captures the error message when the process runner itself throws", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("spawn ENOENT"));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(false);
    expect(claude.binaryCheck.error).toBe("spawn ENOENT");
  });

  it("extracts the first line of stdout (truncated) as the version string on success", async () => {
    const execute = vi.fn().mockImplementation((spawnOpts: { args: string[] }) => {
      if (spawnOpts.args.includes("--version")) {
        return Promise.resolve(result({ stdout: "claude 1.2.3\nextra line" }));
      }
      return Promise.resolve(result({ exitCode: 1 }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.binaryCheck.ok).toBe(true);
    expect(claude.binaryCheck.version).toBe("claude 1.2.3");
  });
});

describe("RuntimeHealthCheck.runPreflight() — auth check variants", () => {
  // Both runtimes are probed concurrently (Promise.all), so call order across
  // runtimes is not deterministic. Dispatch on the actual command/args instead
  // of relying on invocation order.
  function dispatchByArgs(opts: { claudeAuth: ProcessResult; codexAuth?: ProcessResult }) {
    const codexAuth = opts.codexAuth ?? result({ exitCode: 0, stdout: "PONG" });
    return vi.fn().mockImplementation((spawnOpts: { command: string; args: string[] }) => {
      if (spawnOpts.command === "claude") {
        if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
        return Promise.resolve(opts.claudeAuth);
      }
      if (spawnOpts.command === "codex") {
        if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
        return Promise.resolve(codexAuth);
      }
      throw new Error(`unexpected command: ${spawnOpts.command}`);
    });
  }

  it("passes the successPattern auth check when the regex matches stdout+stderr", async () => {
    const execute = dispatchByArgs({ claudeAuth: result({ stdout: '{"loggedIn": true}' }) });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const preflight = await check.runPreflight();
    const claude = preflight.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(true);
    expect(preflight.ok).toBe(true);
  });

  it("fails the successPattern auth check when the pattern is not found", async () => {
    const execute = dispatchByArgs({ claudeAuth: result({ stdout: '{"loggedIn": false}' }) });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.ok).toBe(false);
    expect(claude.authCheck.error).toContain("expected pattern not found");
  });

  it("treats a timed-out auth probe as a failure with a descriptive error", async () => {
    const execute = dispatchByArgs({ claudeAuth: result({ timedOut: true }) });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.error).toContain("timed out");
  });

  it("captures a thrown error from the auth probe", async () => {
    const execute = vi.fn().mockImplementation((spawnOpts: { command: string; args: string[] }) => {
      if (spawnOpts.command === "claude") {
        if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
        return Promise.reject(new Error("probe crashed"));
      }
      if (spawnOpts.args.includes("--version")) return Promise.resolve(result({ stdout: "v1" }));
      return Promise.resolve(result({ exitCode: 0, stdout: "PONG" }));
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const claude = check.getLastResult()!.results.find((r) => r.runtime === "claude-code")!;
    expect(claude.authCheck.error).toBe("probe crashed");
  });

  it("passes the PONG-based auth check (codex) when exit code is 0 and output contains pong", async () => {
    const execute = dispatchByArgs({
      claudeAuth: result({ stdout: '{"loggedIn": true}' }),
      codexAuth: result({ exitCode: 0, stdout: "PONG" }),
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const preflight = await check.runPreflight();
    const codex = preflight.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(true);
  });

  it("fails the PONG-based auth check when exit code is non-zero and no pong is present", async () => {
    const execute = dispatchByArgs({
      claudeAuth: result({ stdout: '{"loggedIn": true}' }),
      codexAuth: result({ exitCode: 1, stderr: "boom" }),
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const codex = check.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.error).toContain("Exit code 1");
  });

  it("passes the PONG-based auth check even on non-zero exit code if pong is present (tolerant path)", async () => {
    const execute = dispatchByArgs({
      claudeAuth: result({ stdout: '{"loggedIn": true}' }),
      codexAuth: result({ exitCode: 1, stdout: "pong" }),
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const preflight = await check.runPreflight();
    const codex = preflight.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.ok).toBe(true);
  });

  it("fails the PONG-based auth check when exit code is 0 but no pong is present", async () => {
    const execute = dispatchByArgs({
      claudeAuth: result({ stdout: '{"loggedIn": true}' }),
      codexAuth: result({ exitCode: 0, stdout: "something unexpected" }),
    });
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);
    const codex = check.getLastResult()!.results.find((r) => r.runtime === "codex")!;
    expect(codex.authCheck.error).toContain("did not return expected response");
  });
});

describe("RuntimeHealthCheck.runPreflight() — overall result shape", () => {
  it("resolves ok:true with both required runtimes passing and logs an info summary", async () => {
    const logger = makeLogger();
    const execute = vi
      .fn()
      .mockResolvedValue(result({ stdout: '{"loggedIn": true} PONG v1' }))
      .mockImplementation(() => Promise.resolve(result({ exitCode: 0, stdout: '{"loggedIn": true} PONG v1' })));
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    const preflight = await check.runPreflight();

    expect(preflight.ok).toBe(true);
    expect(preflight.requiredRuntimes.sort()).toEqual(["claude-code", "codex"]);
    expect(preflight.skippedRuntimes).toEqual(["cursor"]);
    expect(typeof preflight.totalDurationMs).toBe("number");
    expect(
      logger.info.mock.calls.some((c) => c[1] === "Preflight passed: all agent runtimes are accessible and authenticated"),
    ).toBe(true);
  });

  it("logs an error summary listing failing runtimes when preflight fails", async () => {
    const logger = makeLogger();
    const execute = vi.fn().mockResolvedValue(result({ exitCode: 1, stderr: "nope" }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, logger as never);

    await expect(check.runPreflight()).rejects.toThrow(PreflightError);

    expect(
      logger.error.mock.calls.some((c) => c[1] === "Preflight FAILED: one or more agent runtimes are not ready"),
    ).toBe(true);
    const [fields] = logger.error.mock.calls.find((c) => c[1] === "Preflight FAILED: one or more agent runtimes are not ready")!;
    expect((fields as { failures: unknown[] }).failures.length).toBeGreaterThan(0);
  });

  it("caches the result of the latest run via getLastResult()", async () => {
    const execute = vi.fn().mockResolvedValue(result({ stdout: '{"loggedIn": true} PONG v1' }));
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const preflight = await check.runPreflight();
    expect(check.getLastResult()).toEqual(preflight);
  });
});
