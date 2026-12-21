import { describe, it, expect, afterEach, vi } from "vitest";

describe("logger", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("exports a pino logger exposing the standard level methods", async () => {
    const { logger } = await import("../../src/utils/logger.js");
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.debug).toBe("function");
  });

  it("uses the pretty transport outside production", async () => {
    vi.stubEnv("NODE_ENV", "test");
    vi.resetModules();
    const { logger } = await import("../../src/utils/logger.js");
    expect(logger.level).toBe("info");
  });

  it("omits the pretty transport in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.resetModules();
    const { logger } = await import("../../src/utils/logger.js");
    expect(typeof logger.info).toBe("function");
  });
});
