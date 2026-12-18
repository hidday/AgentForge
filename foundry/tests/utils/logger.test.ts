import { afterEach, describe, expect, it, vi } from "vitest";

const pinoMock = vi.fn(() => ({ level: "mock-logger" }));

vi.mock("pino", () => ({
  default: pinoMock,
}));

describe("logger", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    vi.resetModules();
    pinoMock.mockClear();
  });

  it("configures pino with the configured log level and a pretty transport outside production", async () => {
    process.env.NODE_ENV = "test";
    vi.resetModules();
    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledTimes(1);
    const options = pinoMock.mock.calls[0]![0] as { level: string; transport?: unknown };
    expect(options.level).toBe("info");
    expect(options.transport).toEqual({ target: "pino-pretty", options: { colorize: true } });
  });

  it("omits the pretty transport in production", async () => {
    process.env.NODE_ENV = "production";
    vi.resetModules();
    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledTimes(1);
    const options = pinoMock.mock.calls[0]![0] as { transport?: unknown };
    expect(options.transport).toBeUndefined();
  });
});
