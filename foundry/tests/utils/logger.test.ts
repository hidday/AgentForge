import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const pinoFactory = vi.fn(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
}));

vi.mock("pino", () => ({
  default: pinoFactory,
}));

describe("logger", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.resetModules();
    pinoFactory.mockClear();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("constructs pino with the configured log level and a pretty transport outside production", async () => {
    process.env.NODE_ENV = "development";
    vi.doMock("../../src/config/env.js", () => ({
      env: { LOG_LEVEL: "debug" },
    }));

    const { logger } = await import("../../src/utils/logger.js");

    expect(pinoFactory).toHaveBeenCalledTimes(1);
    const [options] = pinoFactory.mock.calls[0] as [Record<string, unknown>];
    expect(options.level).toBe("debug");
    expect(options.transport).toEqual({
      target: "pino-pretty",
      options: { colorize: true },
    });
    expect(logger).toBe(pinoFactory.mock.results[0]?.value);
    expect(logger).toHaveProperty("info");
    expect(logger).toHaveProperty("warn");
    expect(logger).toHaveProperty("error");
    expect(logger).toHaveProperty("debug");
  });

  it("omits the pretty transport in production", async () => {
    process.env.NODE_ENV = "production";
    vi.doMock("../../src/config/env.js", () => ({
      env: { LOG_LEVEL: "info" },
    }));

    await import("../../src/utils/logger.js");

    expect(pinoFactory).toHaveBeenCalledTimes(1);
    const [options] = pinoFactory.mock.calls[0] as [Record<string, unknown>];
    expect(options.level).toBe("info");
    expect(options.transport).toBeUndefined();
  });
});
