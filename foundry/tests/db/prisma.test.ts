import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const DATABASE_URL = "postgresql://test:test@localhost:5432/test";

describe("prisma singleton", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock("../../src/generated/prisma/client.js", () => {
      const PrismaClient = vi.fn().mockImplementation(() => ({
        $disconnect: vi.fn().mockResolvedValue(undefined),
      }));
      return { PrismaClient };
    });
    vi.doMock("@prisma/adapter-pg", () => {
      const PrismaPg = vi.fn().mockImplementation((opts: unknown) => ({ opts }));
      return { PrismaPg };
    });
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL, LOG_LEVEL: "info" },
    }));
  });

  afterEach(() => {
    vi.doUnmock("../../src/generated/prisma/client.js");
    vi.doUnmock("@prisma/adapter-pg");
    vi.doUnmock("../../src/config/env.js");
  });

  it("constructs a client on first call with the configured connection string", async () => {
    const { PrismaClient } = await import("../../src/generated/prisma/client.js");
    const { PrismaPg } = await import("@prisma/adapter-pg");
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const client = getPrismaClient();

    expect(client).toBeDefined();
    expect(PrismaClient).toHaveBeenCalledTimes(1);
    expect(PrismaPg).toHaveBeenCalledTimes(1);
    expect(PrismaPg).toHaveBeenCalledWith(
      expect.objectContaining({ connectionString: DATABASE_URL }),
    );
  });

  it("returns the same instance on subsequent calls (singleton)", async () => {
    const { PrismaClient } = await import("../../src/generated/prisma/client.js");
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(second).toBe(first);
    expect(PrismaClient).toHaveBeenCalledTimes(1);
  });

  it("disconnectPrisma disconnects and resets the singleton so the next call constructs a new instance", async () => {
    const { PrismaClient } = await import("../../src/generated/prisma/client.js");
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    await disconnectPrisma();

    expect(
      (first as unknown as { $disconnect: ReturnType<typeof vi.fn> }).$disconnect,
    ).toHaveBeenCalledTimes(1);

    const second = getPrismaClient();
    expect(second).not.toBe(first);
    expect(PrismaClient).toHaveBeenCalledTimes(2);
  });

  it("disconnectPrisma is a no-op when no client was ever created", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");
    await expect(disconnectPrisma()).resolves.toBeUndefined();
  });

  it("enables query/info/warn/error logging when LOG_LEVEL is debug or trace", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL, LOG_LEVEL: "trace" },
    }));
    const { PrismaClient } = await import("../../src/generated/prisma/client.js");
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    expect(PrismaClient).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
    );
  });

  it("restricts logging to warn/error when LOG_LEVEL is info", async () => {
    const { PrismaClient } = await import("../../src/generated/prisma/client.js");
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    expect(PrismaClient).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["warn", "error"] }),
    );
  });
});
