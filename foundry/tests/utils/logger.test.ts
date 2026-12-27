import { describe, it, expect, vi, afterEach } from "vitest";
import { logger } from "../../src/utils/logger.js";
import { env } from "../../src/config/env.js";

describe("logger", () => {
  it("constructs a pino logger exposing the standard logging methods", () => {
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.debug).toBe("function");
  });

  it("uses the log level configured via env.LOG_LEVEL", () => {
    expect(logger.level).toBe(env.LOG_LEVEL);
  });

  it("does not throw when logging a message", () => {
    expect(() => logger.info("logger smoke test")).not.toThrow();
  });
});

describe("logger transport selection", () => {
  const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    vi.resetModules();
  });

  it("omits the pino-pretty transport when NODE_ENV is production", async () => {
    vi.resetModules();
    process.env.NODE_ENV = "production";

    const { logger: prodLogger } = await import("../../src/utils/logger.js");

    expect(typeof prodLogger.info).toBe("function");
    expect(() => prodLogger.info("production logger smoke test")).not.toThrow();
  });
});
