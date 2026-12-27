import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("parseBaseArgs", () => {
  it("splits a simple space-separated args string", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("--print --output-format json")).toEqual([
      "--print",
      "--output-format",
      "json",
    ]);
  });

  it("collapses repeated whitespace and drops empty tokens", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("  --print    --force  ")).toEqual(["--print", "--force"]);
  });

  it("returns an empty array for an empty string", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("")).toEqual([]);
  });
});

describe("env loading", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
  });

  it("applies documented defaults when only required vars are set", async () => {
    process.env = {
      ...ORIGINAL_ENV,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    };
    delete process.env.PORT;
    delete process.env.AGENT_RUNTIME_MODE;
    delete process.env.SYNC_ON_STARTUP;
    delete process.env.MAX_SKILLS_INJECTED;

    const { env } = await import("../../src/config/env.js");

    expect(env.PORT).toBe(3100);
    expect(env.AGENT_RUNTIME_MODE).toBe("mock");
    expect(env.CLAUDE_CODE_COMMAND).toBe("claude");
    expect(env.SYNC_ON_STARTUP).toBe(false);
    expect(env.MAX_SKILLS_INJECTED).toBe(3);
    expect(env.NOVELTY_SIMILARITY_THRESHOLD).toBe(0.5);
  });

  it("coerces numeric and boolean-like env vars", async () => {
    process.env = {
      ...ORIGINAL_ENV,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      PORT: "4000",
      SYNC_ON_STARTUP: "true",
      MAX_SKILLS_INJECTED: "5",
    };

    const { env } = await import("../../src/config/env.js");

    expect(env.PORT).toBe(4000);
    expect(env.SYNC_ON_STARTUP).toBe(true);
    expect(env.MAX_SKILLS_INJECTED).toBe(5);
  });

  it("treats SYNC_ON_STARTUP='0' as false and '1' as true", async () => {
    process.env = {
      ...ORIGINAL_ENV,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      SYNC_ON_STARTUP: "0",
    };
    const { env: envZero } = await import("../../src/config/env.js");
    expect(envZero.SYNC_ON_STARTUP).toBe(false);

    vi.resetModules();
    process.env.SYNC_ON_STARTUP = "1";
    const { env: envOne } = await import("../../src/config/env.js");
    expect(envOne.SYNC_ON_STARTUP).toBe(true);
  });

  it("logs a formatted error and exits the process when required vars are missing", async () => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.DATABASE_URL;

    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await import("../../src/config/env.js");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("logs a formatted error and exits the process when a var fails validation", async () => {
    process.env = {
      ...ORIGINAL_ENV,
      DATABASE_URL: "not-a-valid-url",
    };

    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await import("../../src/config/env.js");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
