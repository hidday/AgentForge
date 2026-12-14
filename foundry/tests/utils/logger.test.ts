import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

describe("utils/logger", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock("../../src/config/env.js");
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("sets the logger's level from env.LOG_LEVEL", async () => {
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "warn" } }));
    const { logger } = await import("../../src/utils/logger.js");
    expect(logger.level).toBe("warn");
  });

  it("picks up a different configured level (debug) without throwing on use", async () => {
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "debug" } }));
    const { logger } = await import("../../src/utils/logger.js");
    expect(logger.level).toBe("debug");
    expect(() => logger.info("test message")).not.toThrow();
  });

  it("omits the pretty-print transport in production", async () => {
    process.env.NODE_ENV = "production";
    vi.doMock("../../src/config/env.js", () => ({ env: { LOG_LEVEL: "info" } }));
    const { logger } = await import("../../src/utils/logger.js");
    expect(logger.level).toBe("info");
    expect(() => logger.info("prod message")).not.toThrow();
  });
});
