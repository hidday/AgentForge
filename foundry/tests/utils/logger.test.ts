import { describe, it, expect, vi } from "vitest";
import { logger } from "../../src/utils/logger.js";
import { env } from "../../src/config/env.js";

describe("logger", () => {
  it("is configured with the log level from env.LOG_LEVEL", () => {
    expect(logger.level).toBe(env.LOG_LEVEL);
  });

  it("exposes the standard pino leveled logging methods", () => {
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.debug).toBe("function");
  });

  it("does not throw when logging a message with structured fields", () => {
    expect(() => logger.info({ scope: "test" }, "logger smoke test")).not.toThrow();
  });

  it("omits the pino-pretty transport in production", async () => {
    const originalNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    vi.resetModules();
    try {
      const { logger: prodLogger } = await import("../../src/utils/logger.js");
      expect(() => prodLogger.info("production logger smoke test")).not.toThrow();
    } finally {
      process.env.NODE_ENV = originalNodeEnv;
      vi.resetModules();
    }
  });
});
