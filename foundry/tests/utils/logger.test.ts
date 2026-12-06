import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const pinoMock = vi.fn().mockReturnValue({ fakeLogger: true });

vi.mock("pino", () => ({
  default: pinoMock,
}));

describe("utils/logger", () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

  beforeEach(() => {
    vi.resetModules();
    pinoMock.mockClear();
  });

  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    vi.doUnmock("../../src/config/env.js");
  });

  it("configures pino with the pretty transport and env log level outside production", async () => {
    process.env.NODE_ENV = "test";
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "debug" } }));

    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledTimes(1);
    expect(pinoMock).toHaveBeenCalledWith({
      level: "debug",
      transport: { target: "pino-pretty", options: { colorize: true } },
    });
  });

  it("omits the transport in production", async () => {
    process.env.NODE_ENV = "production";
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "info" } }));

    await import("../../src/utils/logger.js");

    expect(pinoMock).toHaveBeenCalledWith({
      level: "info",
      transport: undefined,
    });
  });

  it("exports the pino instance as `logger`", async () => {
    process.env.NODE_ENV = "test";
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "warn" } }));

    const { logger } = await import("../../src/utils/logger.js");

    expect(logger).toEqual({ fakeLogger: true });
  });
});
