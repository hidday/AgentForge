import { afterEach, describe, expect, it, vi } from "vitest";

const disconnectMock = vi.fn().mockResolvedValue(undefined);
const PrismaClientMock = vi.fn().mockImplementation(() => ({ $disconnect: disconnectMock }));
const PrismaPgMock = vi.fn().mockImplementation((opts: unknown) => ({ opts }));

vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: PrismaClientMock,
}));
vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: PrismaPgMock,
}));

describe("prisma client singleton", () => {
  afterEach(() => {
    vi.resetModules();
    PrismaClientMock.mockClear();
    PrismaPgMock.mockClear();
    disconnectMock.mockClear();
  });

  it("creates the client once and reuses it across calls", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(first).toBe(second);
    expect(PrismaClientMock).toHaveBeenCalledTimes(1);
  });

  it("wires the adapter with the configured DATABASE_URL", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    expect(PrismaPgMock).toHaveBeenCalledWith({ connectionString: process.env.DATABASE_URL });
  });

  it("uses minimal logging (warn/error) when LOG_LEVEL is not debug/trace", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    const callArgs = PrismaClientMock.mock.calls[0]![0] as { log: string[] };
    expect(callArgs.log).toEqual(["warn", "error"]);
  });

  it("disconnects and clears the singleton so the next call creates a fresh client", async () => {
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);

    getPrismaClient();
    expect(PrismaClientMock).toHaveBeenCalledTimes(2);
  });

  it("uses verbose logging (query/info/warn/error) when LOG_LEVEL is debug", async () => {
    const originalLogLevel = process.env.LOG_LEVEL;
    process.env.LOG_LEVEL = "debug";
    vi.resetModules();

    try {
      const { getPrismaClient } = await import("../../src/db/prisma.js");
      getPrismaClient();

      const callArgs = PrismaClientMock.mock.calls[0]![0] as { log: string[] };
      expect(callArgs.log).toEqual(["query", "info", "warn", "error"]);
    } finally {
      if (originalLogLevel === undefined) {
        delete process.env.LOG_LEVEL;
      } else {
        process.env.LOG_LEVEL = originalLogLevel;
      }
      vi.resetModules();
    }
  });

  it("disconnectPrisma is a no-op when no client has been created yet", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMock).not.toHaveBeenCalled();
  });
});
