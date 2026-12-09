import { describe, it, expect } from "vitest";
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
});
