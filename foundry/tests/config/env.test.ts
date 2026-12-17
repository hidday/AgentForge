import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const VALID_DATABASE_URL = "postgresql://test:test@localhost:5432/test";

describe("env loading", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL = VALID_DATABASE_URL;
  });

  afterEach(() => {
    process.env.DATABASE_URL = originalDatabaseUrl;
    vi.unstubAllGlobals();
  });

  it("parses a valid environment into the typed env object", async () => {
    const { env } = await import("../../src/config/env.js");
    expect(env.DATABASE_URL).toBe(VALID_DATABASE_URL);
    expect(env.PORT).toBe(3100);
  });

  it("logs the validation errors and exits the process when the environment is invalid", async () => {
    delete process.env.DATABASE_URL;

    const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Error("process.exit called");
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(import("../../src/config/env.js")).rejects.toThrow("process.exit called");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(exitSpy).toHaveBeenCalledWith(1);

    exitSpy.mockRestore();
    errorSpy.mockRestore();
  });
});

describe("parseBaseArgs", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    vi.resetModules();
    process.env.DATABASE_URL = VALID_DATABASE_URL;
  });

  afterEach(() => {
    process.env.DATABASE_URL = originalDatabaseUrl;
  });

  it("splits a whitespace-separated args string into an array", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("--print  --output-format json")).toEqual([
      "--print",
      "--output-format",
      "json",
    ]);
  });

  it("returns an empty array for an empty or all-whitespace string", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("")).toEqual([]);
    expect(parseBaseArgs("   ")).toEqual([]);
  });
});
