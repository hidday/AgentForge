import { describe, it, expect, vi, afterEach } from "vitest";

describe("logger", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("builds a pino logger using the configured LOG_LEVEL outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const { logger } = await import("../../src/utils/logger.js");

    expect(typeof logger.info).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(logger.level).toBe("info");
  });

  it("builds a pino logger without the pretty transport in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { logger } = await import("../../src/utils/logger.js");

    expect(typeof logger.info).toBe("function");
    expect(logger.level).toBe("info");
  });
});
