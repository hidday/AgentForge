import { describe, it, expect, vi, afterEach } from "vitest";

describe("parseBaseArgs", () => {
  it("splits on whitespace and drops empty tokens", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");

    expect(parseBaseArgs("--print --output-format json")).toEqual([
      "--print",
      "--output-format",
      "json",
    ]);
  });

  it("collapses repeated whitespace and trims leading/trailing space", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");

    expect(parseBaseArgs("  --force   --trust  ")).toEqual(["--force", "--trust"]);
  });

  it("returns an empty array for an empty string", async () => {
    const { parseBaseArgs } = await import("../../src/config/env.js");

    expect(parseBaseArgs("")).toEqual([]);
  });
});

describe("loadEnv failure path", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("logs the validation error and exits the process when required env vars are invalid", async () => {
    vi.resetModules();
    process.env = { ...originalEnv, DATABASE_URL: "not-a-valid-url" };

    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as unknown as never);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    await import("../../src/config/env.js");

    expect(errorSpy).toHaveBeenCalledWith("Invalid environment configuration:");
    expect(errorSpy).toHaveBeenCalledTimes(2);
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it("loads successfully and applies defaults when the environment is valid", async () => {
    vi.resetModules();
    process.env = {
      ...originalEnv,
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
    };
    delete process.env.PORT;
    delete process.env.LOG_LEVEL;

    const exitSpy = vi
      .spyOn(process, "exit")
      .mockImplementation((() => undefined) as unknown as never);

    const { env } = await import("../../src/config/env.js");

    expect(exitSpy).not.toHaveBeenCalled();
    expect(env.PORT).toBe(3100);
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.AGENT_RUNTIME_MODE).toBe("mock");
  });
});
