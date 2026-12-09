import { describe, it, expect, vi, beforeEach } from "vitest";

const disconnect = vi.fn().mockResolvedValue(undefined);

vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: vi.fn().mockImplementation(() => ({ $disconnect: disconnect })),
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: vi.fn().mockImplementation((opts: unknown) => ({ opts })),
}));

describe("db/prisma singleton", () => {
  beforeEach(() => {
    vi.resetModules();
    disconnect.mockClear();
  });

  it("getPrismaClient() returns the same instance on repeated calls (singleton)", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(first).toBe(second);
  });

  it("disconnectPrisma() disconnects the existing client and clears the singleton", async () => {
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const client = getPrismaClient();
    await disconnectPrisma();

    expect(client.$disconnect).toHaveBeenCalledTimes(1);

    const next = getPrismaClient();
    expect(next).not.toBe(client);
  });

  it("disconnectPrisma() is a no-op when no client has been created yet", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnect).not.toHaveBeenCalled();
  });

  it("enables query/info logging when LOG_LEVEL is debug", async () => {
    const prismaPgCtor = (await import("@prisma/adapter-pg")).PrismaPg as unknown as ReturnType<
      typeof vi.fn
    >;
    prismaPgCtor.mockClear();
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "debug" },
    }));
    const prismaClientCtor = (await import("../../src/generated/prisma/client.js"))
      .PrismaClient as unknown as ReturnType<typeof vi.fn>;
    prismaClientCtor.mockClear();

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(prismaClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
    );

    vi.doUnmock("../../src/config/env.js");
  });
});
