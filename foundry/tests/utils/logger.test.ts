import { describe, it, expect, afterEach, vi } from "vitest";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

describe("logger", () => {
  afterEach(() => {
    process.env.NODE_ENV = ORIGINAL_NODE_ENV;
    vi.resetModules();
  });

  it("exposes a pino logger whose level matches env.LOG_LEVEL in non-production mode", async () => {
    process.env.NODE_ENV = "test";
    vi.resetModules();
    const { logger } = await import("../../src/utils/logger.js");
    const { env } = await import("../../src/config/env.js");

    expect(logger.level).toBe(env.LOG_LEVEL);
    expect(typeof logger.info).toBe("function");
  });

  it("constructs successfully without a pretty transport in production mode", async () => {
    process.env.NODE_ENV = "production";
    vi.resetModules();
    const { logger } = await import("../../src/utils/logger.js");
    const { env } = await import("../../src/config/env.js");

    expect(logger.level).toBe(env.LOG_LEVEL);
    expect(typeof logger.warn).toBe("function");
  });
});
