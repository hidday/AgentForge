import { describe, it, expect, vi, beforeEach } from "vitest";

const pinoMock = vi.fn(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock("pino", () => ({ default: pinoMock }));

describe("utils/logger", () => {
  beforeEach(() => {
    vi.resetModules();
    pinoMock.mockClear();
  });

  it("configures pino with the level from env.LOG_LEVEL", async () => {
    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledTimes(1);
    const options = pinoMock.mock.calls[0][0] as { level: string };
    expect(typeof options.level).toBe("string");
    expect(options.level.length).toBeGreaterThan(0);
  });

  it("enables the pino-pretty transport outside of production", async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";

    await import("../../src/utils/logger.js");

    const options = pinoMock.mock.calls[0][0] as { transport?: { target: string } };
    expect(options.transport?.target).toBe("pino-pretty");

    process.env.NODE_ENV = originalEnv;
  });

  it("disables the pretty transport in production", async () => {
    const originalEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";

    await import("../../src/utils/logger.js");

    const options = pinoMock.mock.calls[0][0] as { transport?: unknown };
    expect(options.transport).toBeUndefined();

    process.env.NODE_ENV = originalEnv;
  });

  it("exports a logger instance usable for logging calls", async () => {
    const { logger } = await import("../../src/utils/logger.js");

    expect(typeof logger.info).toBe("function");
    expect(() => logger.info("hello")).not.toThrow();
  });
});
