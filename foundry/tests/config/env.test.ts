import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parseBaseArgs } from "../../src/config/env.js";

describe("parseBaseArgs", () => {
  it("splits a simple space-separated argument string", () => {
    expect(parseBaseArgs("--print --output-format json")).toEqual([
      "--print",
      "--output-format",
      "json",
    ]);
  });

  it("collapses runs of whitespace and ignores leading/trailing whitespace", () => {
    expect(parseBaseArgs("  --print   --force  ")).toEqual(["--print", "--force"]);
  });

  it("returns an empty array for an empty string", () => {
    expect(parseBaseArgs("")).toEqual([]);
  });

  it("returns an empty array for a whitespace-only string", () => {
    expect(parseBaseArgs("   ")).toEqual([]);
  });

  it("returns a single-element array for a single argument", () => {
    expect(parseBaseArgs("exec")).toEqual(["exec"]);
  });
});

describe("env module loading", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("parses a valid environment into typed, defaulted values", async () => {
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    delete process.env.PORT;
    delete process.env.LOG_LEVEL;

    const { env } = await import("../../src/config/env.js");

    expect(env.DATABASE_URL).toBe("postgresql://test:test@localhost:5432/test");
    expect(env.PORT).toBe(3100);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.AGENT_RUNTIME_MODE).toBe("mock");
  });

  it("coerces numeric and boolean-like string env vars", async () => {
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    process.env.PORT = "4000";
    process.env.SYNC_ON_STARTUP = "1";
    process.env.NOVELTY_SIMILARITY_THRESHOLD = "0.75";

    const { env } = await import("../../src/config/env.js");

    expect(env.PORT).toBe(4000);
    expect(env.SYNC_ON_STARTUP).toBe(true);
    expect(env.NOVELTY_SIMILARITY_THRESHOLD).toBe(0.75);
  });

  it("treats SYNC_ON_STARTUP='false' as false after the transform", async () => {
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    process.env.SYNC_ON_STARTUP = "false";

    const { env } = await import("../../src/config/env.js");

    expect(env.SYNC_ON_STARTUP).toBe(false);
  });

  it("logs the validation error and exits the process when the environment is invalid", async () => {
    process.env.DATABASE_URL = "not-a-valid-url";

    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);

    await import("../../src/config/env.js");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("reports the DATABASE_URL field in the formatted error when it is missing entirely", async () => {
    delete process.env.DATABASE_URL;

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process, "exit").mockImplementation(() => undefined as never);

    await import("../../src/config/env.js");

    const formatted = (console.error as unknown as ReturnType<typeof vi.fn>).mock.calls[1]![0];
    expect(formatted).toHaveProperty("DATABASE_URL");
  });
});
