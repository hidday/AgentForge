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

  it("collapses multiple consecutive spaces", () => {
    expect(parseBaseArgs("--print    --force")).toEqual(["--print", "--force"]);
  });

  it("returns an empty array for an empty string", () => {
    expect(parseBaseArgs("")).toEqual([]);
  });

  it("returns an empty array for a whitespace-only string", () => {
    expect(parseBaseArgs("   ")).toEqual([]);
  });

  it("trims leading and trailing whitespace", () => {
    expect(parseBaseArgs("  exec -  ")).toEqual(["exec", "-"]);
  });
});

const ORIGINAL_ENV = { ...process.env };

describe("env module loading", () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
    exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it("loads successfully and applies defaults when optional vars are absent", async () => {
    process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/test";
    delete process.env.PORT;
    delete process.env.LOG_LEVEL;

    const { env } = await import("../../src/config/env.js");

    expect(env.PORT).toBe(3100);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.AGENT_RUNTIME_MODE).toBe("mock");
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("logs the validation error and calls process.exit(1) when DATABASE_URL is invalid", async () => {
    process.env.DATABASE_URL = "not-a-valid-url";

    await import("../../src/config/env.js");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("logs the validation error and calls process.exit(1) when DATABASE_URL is missing", async () => {
    delete process.env.DATABASE_URL;

    await import("../../src/config/env.js");

    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
