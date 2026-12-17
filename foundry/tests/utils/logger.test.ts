import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("logger", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    vi.doUnmock("../../src/config/env.js");
    vi.doUnmock("pino");
  });

  it("configures pino with the level from env and provides a working logger", async () => {
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "debug" } }));

    const { logger } = await import("../../src/utils/logger.js");

    expect(logger.level).toBe("debug");
    expect(() => logger.info("hello from test")).not.toThrow();
  });

  it("enables the pino-pretty transport outside production", async () => {
    process.env.NODE_ENV = "test";
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "info" } }));
    const pinoMock = vi.fn().mockImplementation((opts: { level: string }) => ({
      level: opts.level,
      info: vi.fn(),
    }));
    vi.doMock("pino", () => ({ default: pinoMock }));

    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "info",
        transport: { target: "pino-pretty", options: { colorize: true } },
      }),
    );
  });

  it("disables the pretty transport in production", async () => {
    process.env.NODE_ENV = "production";
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "warn" } }));
    const pinoMock = vi.fn().mockImplementation((opts: { level: string }) => ({
      level: opts.level,
      info: vi.fn(),
    }));
    vi.doMock("pino", () => ({ default: pinoMock }));

    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledWith(
      expect.objectContaining({ level: "warn", transport: undefined }),
    );
  });
});
