import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockClientInstances: unknown[] = [];
const disconnectMocks: ReturnType<typeof vi.fn>[] = [];

vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: vi.fn().mockImplementation((options: unknown) => {
    const disconnect = vi.fn().mockResolvedValue(undefined);
    disconnectMocks.push(disconnect);
    const instance = { options, $disconnect: disconnect };
    mockClientInstances.push(instance);
    return instance;
  }),
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: vi.fn().mockImplementation((options: unknown) => ({ adapter: true, options })),
}));

describe("db/prisma", () => {
  beforeEach(() => {
    vi.resetModules();
    mockClientInstances.length = 0;
    disconnectMocks.length = 0;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("getPrismaClient() lazily creates a single PrismaClient instance and reuses it on subsequent calls", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(first).toBe(second);
    expect(mockClientInstances).toHaveLength(1);
  });

  it("disconnectPrisma() disconnects the client and clears the singleton so a later call creates a fresh one", async () => {
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMocks[0]).toHaveBeenCalledOnce();

    const second = getPrismaClient();
    expect(second).not.toBe(first);
    expect(mockClientInstances).toHaveLength(2);
  });

  it("disconnectPrisma() is a no-op when no client has been created yet", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMocks).toHaveLength(0);
  });
});
