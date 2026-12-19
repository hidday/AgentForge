import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("parseBaseArgs", () => {
  it("splits a basic space-separated args string", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("--print --output-format json")).toEqual([
      "--print",
      "--output-format",
      "json",
    ]);
  });

  it("collapses repeated whitespace and trims leading/trailing whitespace", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("  --print    --force  ")).toEqual(["--print", "--force"]);
  });

  it("returns an empty array for an empty string", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");
    expect(parseBaseArgs("")).toEqual([]);
  });
});

describe("env (module load behavior)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("logs the validation errors and exits the process when required env vars are invalid", async () => {
    process.env = { ...originalEnv, DATABASE_URL: "not-a-valid-url" };

    const exitSpy = vi.spyOn(process, "exit").mockImplementation(((): never => {
      throw new Error("process.exit called");
    }) as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(import("../../src/config/env.js")).rejects.toThrow("process.exit called");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("parses successfully and applies defaults when env vars are valid", async () => {
    process.env = {
      ...originalEnv,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    };
    delete process.env.PORT;
    delete process.env.AGENT_RUNTIME_MODE;
    delete process.env.LOG_LEVEL;

    const mod = await import("../../src/config/env.js");

    expect(mod.env.PORT).toBe(3100);
    expect(mod.env.AGENT_RUNTIME_MODE).toBe("mock");
    expect(mod.env.LOG_LEVEL).toBe("info");
    expect(mod.env.DATABASE_URL).toBe("postgresql://test:test@localhost:5432/test");
  });

  it("coerces the SYNC_ON_STARTUP flag from string to boolean", async () => {
    process.env = {
      ...originalEnv,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      SYNC_ON_STARTUP: "1",
    };

    const mod = await import("../../src/config/env.js");
    expect(mod.env.SYNC_ON_STARTUP).toBe(true);
  });
});
