import { describe, it, expect, vi } from "vitest";
import { RuntimeHealthCheck } from "../../src/runtime/runtimeHealthCheck.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeResult(overrides: Partial<ProcessResult> = {}): ProcessResult {
  return { stdout: "", stderr: "", exitCode: 0, durationMs: 5, timedOut: false, ...overrides };
}

describe("RuntimeHealthCheck.checkBinary — non-Error throw from the process runner", () => {
  it("falls back to String(err) when the version probe rejects with a non-Error value", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    // eslint-disable-next-line @typescript-eslint/no-throw-literal
    const execute = vi.fn().mockRejectedValue("spawn EACCES (permission denied)");
    const check = new RuntimeHealthCheck({ execute } as never, configs, makeLogger() as never);

    const binaryCheck = await (
      check as unknown as {
        checkBinary: (c: { command: string; versionArgs: string[] }) => Promise<{
          ok: boolean;
          error?: string;
        }>;
      }
    ).checkBinary({ command: "claude", versionArgs: ["--version"] });

    expect(binaryCheck.ok).toBe(false);
    expect(binaryCheck.error).toBe("spawn EACCES (permission denied)");
  });
});

describe("RuntimeHealthCheck.checkAuth — exitCodeOnly failure with empty stderr falls back to stdout", () => {
  it("uses stdout in the error message when stderr is empty on a non-zero exit", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    const execute = vi
      .fn()
      .mockResolvedValue(makeResult({ exitCode: 1, stderr: "", stdout: "not authenticated: run login" }));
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
    expect(authCheck.error).toContain("not authenticated: run login");
  });
});

describe("RuntimeHealthCheck.checkAuth — non-Error throw from the process runner", () => {
  it("falls back to String(err) when the auth probe rejects with a non-Error value", async () => {
    const configs = RuntimeHealthCheck.buildRuntimeConfigs("claude", [], "codex", [], "agent");
    // eslint-disable-next-line @typescript-eslint/no-throw-literal
    const execute = vi.fn().mockRejectedValue("ECONNRESET");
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
    expect(authCheck.error).toBe("ECONNRESET");
  });
});
