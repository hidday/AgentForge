import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaClientInstances: unknown[] = [];
const disconnectMock = vi.fn().mockResolvedValue(undefined);

vi.mock("../../src/generated/prisma/client.js", () => {
  return {
    PrismaClient: vi.fn().mockImplementation((opts: unknown) => {
      const instance = { opts, $disconnect: disconnectMock };
      prismaClientInstances.push(instance);
      return instance;
    }),
  };
});

vi.mock("@prisma/adapter-pg", () => {
  return {
    PrismaPg: vi.fn().mockImplementation((opts: unknown) => ({ opts })),
  };
});

describe("db/prisma singleton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaClientInstances.length = 0;
    vi.resetModules();
  });

  it("getPrismaClient() returns the same instance on repeated calls (lazy singleton)", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(first).toBe(second);
    expect(prismaClientInstances).toHaveLength(1);
  });

  it("disconnectPrisma() disconnects and clears the singleton so the next call builds a fresh client", async () => {
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);

    const second = getPrismaClient();

    expect(second).not.toBe(first);
    expect(prismaClientInstances).toHaveLength(2);
  });

  it("disconnectPrisma() is a no-op when no client has been created yet", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it("enables query/info/warn/error logging when LOG_LEVEL is debug", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "debug" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(prismaClientInstances[0]).toMatchObject({
      opts: { log: ["query", "info", "warn", "error"] },
    });
  });

  it("limits logging to warn/error when LOG_LEVEL is info", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(prismaClientInstances[0]).toMatchObject({
      opts: { log: ["warn", "error"] },
    });
  });
});
