import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const disconnectMock = vi.fn().mockResolvedValue(undefined);
const PrismaClientMock = vi.fn().mockImplementation(() => ({
  $disconnect: disconnectMock,
}));
const PrismaPgMock = vi.fn().mockImplementation((opts: unknown) => ({ opts }));

vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: PrismaClientMock,
}));

vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: PrismaPgMock,
}));

describe("getPrismaClient / disconnectPrisma", () => {
  beforeEach(() => {
    vi.resetModules();
    PrismaClientMock.mockClear();
    PrismaPgMock.mockClear();
    disconnectMock.mockClear();
  });

  afterEach(() => {
    vi.resetModules();
  });

  it("constructs a single PrismaClient instance and reuses it across calls", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(first).toBe(second);
    expect(PrismaClientMock).toHaveBeenCalledTimes(1);
  });

  it("passes a PrismaPg adapter built from env.DATABASE_URL", async () => {
    const { env } = await import("../../src/config/env.js");
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    expect(PrismaPgMock).toHaveBeenCalledWith({ connectionString: env.DATABASE_URL });
    const ctorArgs = PrismaClientMock.mock.calls[0][0] as { adapter: unknown };
    expect(ctorArgs.adapter).toEqual({ opts: { connectionString: env.DATABASE_URL } });
  });

  it("disconnectPrisma calls $disconnect and clears the singleton so the next call re-constructs it", async () => {
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const client = getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);

    const next = getPrismaClient();
    expect(PrismaClientMock).toHaveBeenCalledTimes(2);
    expect(next).not.toBe(client);
  });

  it("disconnectPrisma is a no-op when no client has been created yet", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMock).not.toHaveBeenCalled();
  });

  it("enables query/info/warn/error logging when LOG_LEVEL is debug or trace", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "debug" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    const ctorArgs = PrismaClientMock.mock.calls[0][0] as { log: string[] };
    expect(ctorArgs.log).toEqual(["query", "info", "warn", "error"]);
  });

  it("restricts logging to warn/error when LOG_LEVEL is info", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    const ctorArgs = PrismaClientMock.mock.calls[0][0] as { log: string[] };
    expect(ctorArgs.log).toEqual(["warn", "error"]);
  });
});
