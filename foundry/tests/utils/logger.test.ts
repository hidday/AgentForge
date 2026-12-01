import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const ORIGINAL_ENV = { ...process.env };

describe("logger module", () => {
  beforeEach(() => {
    vi.resetModules();
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.doUnmock("pino");
  });

  it("configures pino with a pino-pretty transport when NODE_ENV is not 'production'", async () => {
    const pinoFn = vi.fn(() => ({ level: "info" }));
    vi.doMock("pino", () => ({ default: pinoFn }));
    process.env.NODE_ENV = "development";

    await import("../../src/utils/logger.js");

    expect(pinoFn).toHaveBeenCalledWith(
      expect.objectContaining({
        transport: { target: "pino-pretty", options: { colorize: true } },
      }),
    );
  });

  it("omits the transport (undefined) when NODE_ENV is 'production'", async () => {
    const pinoFn = vi.fn(() => ({ level: "info" }));
    vi.doMock("pino", () => ({ default: pinoFn }));
    process.env.NODE_ENV = "production";

    await import("../../src/utils/logger.js");

    expect(pinoFn).toHaveBeenCalledWith(expect.objectContaining({ transport: undefined }));
  });

  it("passes env.LOG_LEVEL through as the pino level", async () => {
    const pinoFn = vi.fn(() => ({ level: "debug" }));
    vi.doMock("pino", () => ({ default: pinoFn }));
    process.env.NODE_ENV = "development";
    process.env.LOG_LEVEL = "debug";

    await import("../../src/utils/logger.js");

    expect(pinoFn).toHaveBeenCalledWith(expect.objectContaining({ level: "debug" }));
  });

  it("exports a real, usable pino Logger instance when not mocked", async () => {
    const { logger } = await import("../../src/utils/logger.js");

    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.debug).toBe("function");
  });
});
