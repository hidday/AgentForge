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
});
