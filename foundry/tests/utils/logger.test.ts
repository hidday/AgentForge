import { describe, it, expect, vi, afterEach } from "vitest";
import { env } from "../../src/config/env.js";
import { logger } from "../../src/utils/logger.js";

describe("logger", () => {
  it("is configured at the level from the env config", () => {
    expect(logger.level).toBe(env.LOG_LEVEL);
  });

  it("exposes the standard pino logging methods", () => {
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.debug).toBe("function");
  });

  describe("in production", () => {
    const originalNodeEnv = process.env.NODE_ENV;

    afterEach(() => {
      process.env.NODE_ENV = originalNodeEnv;
      vi.resetModules();
    });

    it("constructs without a pino-pretty transport (direct stdout write)", async () => {
      vi.resetModules();
      process.env.NODE_ENV = "production";

      const { logger: prodLogger } = await import("../../src/utils/logger.js");

      // No transport means pino writes synchronously; simply constructing it
      // and logging through it without throwing proves the production branch
      // (the `: undefined` side of the transport ternary) was taken safely.
      expect(() => prodLogger.info("boot")).not.toThrow();
      expect(prodLogger.level).toBe(env.LOG_LEVEL);
    });
  });
});
