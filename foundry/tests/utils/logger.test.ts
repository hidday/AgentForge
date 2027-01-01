import { describe, it, expect } from "vitest";
import { logger } from "../../src/utils/logger.js";

describe("logger", () => {
  it("exports a pino-compatible logger with the standard level methods", () => {
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.warn).toBe("function");
    expect(typeof logger.error).toBe("function");
    expect(typeof logger.debug).toBe("function");
  });

  it("logs without throwing", () => {
    expect(() => logger.info({ foo: "bar" }, "test message")).not.toThrow();
  });
});
