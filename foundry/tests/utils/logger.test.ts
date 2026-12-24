import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const pinoCalls: unknown[] = [];

vi.mock("pino", () => ({
  default: vi.fn((options: unknown) => {
    pinoCalls.push(options);
    return { level: (options as { level: string }).level };
  }),
}));

describe("utils/logger", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    vi.resetModules();
    pinoCalls.length = 0;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("configures pino with pretty-printing when NODE_ENV is not production", async () => {
    process.env.NODE_ENV = "test";

    await import("../../src/utils/logger.js");

    expect(pinoCalls[0]).toMatchObject({
      transport: { target: "pino-pretty", options: { colorize: true } },
    });
  });

  it("omits the pretty-print transport when NODE_ENV is production", async () => {
    process.env.NODE_ENV = "production";

    await import("../../src/utils/logger.js");

    expect(pinoCalls[0]).toMatchObject({ transport: undefined });
  });

  it("sets the pino level from the configured LOG_LEVEL env var", async () => {
    process.env.NODE_ENV = "test";

    const { logger } = await import("../../src/utils/logger.js");

    expect(logger.level).toBe(process.env.LOG_LEVEL ?? "info");
  });
});
