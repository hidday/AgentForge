import { describe, it, expect, vi, afterEach } from "vitest";

describe("logger", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    vi.doUnmock("pino");
    vi.resetModules();
  });

  it("configures pino with the env LOG_LEVEL and a pino-pretty transport outside production", async () => {
    process.env.NODE_ENV = "development";
    const pinoMock = vi.fn(() => ({ level: "info" }));
    vi.doMock("pino", () => ({ default: pinoMock }));
    vi.resetModules();

    const { env } = await import("../../src/config/env.js");
    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledTimes(1);
    expect(pinoMock).toHaveBeenCalledWith({
      level: env.LOG_LEVEL,
      transport: { target: "pino-pretty", options: { colorize: true } },
    });
  });

  it("omits the transport entirely in production", async () => {
    process.env.NODE_ENV = "production";
    const pinoMock = vi.fn(() => ({ level: "info" }));
    vi.doMock("pino", () => ({ default: pinoMock }));
    vi.resetModules();

    const { env } = await import("../../src/config/env.js");
    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledWith({
      level: env.LOG_LEVEL,
      transport: undefined,
    });
  });

  it("exports the pino Logger instance and its type alias is usable", async () => {
    vi.resetModules();
    const { logger } = await import("../../src/utils/logger.js");
    expect(logger).toBeDefined();
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
  });
});
