import { afterEach, describe, expect, it, vi } from "vitest";
import { parseBaseArgs } from "../../src/config/env.js";

describe("parseBaseArgs", () => {
  it("splits on whitespace and drops empty segments", () => {
    expect(parseBaseArgs("--print  --output-format json")).toEqual([
      "--print",
      "--output-format",
      "json",
    ]);
  });

  it("returns an empty array for a blank string", () => {
    expect(parseBaseArgs("   ")).toEqual([]);
    expect(parseBaseArgs("")).toEqual([]);
  });

  it("returns a single-element array for a single token", () => {
    expect(parseBaseArgs("claude")).toEqual(["claude"]);
  });
});

describe("env loading failure path", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("logs the validation error and exits the process when required env vars are invalid", async () => {
    delete process.env.DATABASE_URL;
    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((): never => {
      throw new Error("process.exit called");
    }) as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.resetModules();
    await expect(import("../../src/config/env.js")).rejects.toThrow("process.exit called");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
