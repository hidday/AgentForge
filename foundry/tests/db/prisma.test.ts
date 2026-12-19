import { describe, it, expect, vi, beforeEach } from "vitest";

const TEST_DATABASE_URL = "postgresql://test:test@localhost:5432/test";

async function loadPrismaModule(options: {
  PrismaClientMock: ReturnType<typeof vi.fn>;
  logLevel?: string;
}) {
  const { PrismaClientMock, logLevel = "info" } = options;

  vi.doMock("../../src/generated/prisma/client.js", () => ({
    PrismaClient: PrismaClientMock,
  }));
  vi.doMock("@prisma/adapter-pg", () => ({
    PrismaPg: vi.fn().mockImplementation((opts: unknown) => ({ opts })),
  }));
  vi.doMock("../../src/config/env.js", () => ({
    env: { LOG_LEVEL: logLevel, DATABASE_URL: TEST_DATABASE_URL },
  }));

  return import("../../src/db/prisma.js");
}

describe("db/prisma", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("constructs a PrismaClient on first call and returns the same cached instance on later calls", async () => {
    const fakeClient = { $disconnect: vi.fn().mockResolvedValue(undefined) };
    const PrismaClientMock = vi.fn().mockImplementation(() => fakeClient);

    const { getPrismaClient } = await loadPrismaModule({ PrismaClientMock });

    const client1 = getPrismaClient();
    const client2 = getPrismaClient();

    expect(client1).toBe(client2);
    expect(PrismaClientMock).toHaveBeenCalledTimes(1);
  });

  it("enables verbose query logging when LOG_LEVEL is 'debug'", async () => {
    const PrismaClientMock = vi.fn().mockImplementation(() => ({ $disconnect: vi.fn() }));

    const { getPrismaClient } = await loadPrismaModule({ PrismaClientMock, logLevel: "debug" });
    getPrismaClient();

    expect(PrismaClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
    );
  });

  it("enables verbose query logging when LOG_LEVEL is 'trace'", async () => {
    const PrismaClientMock = vi.fn().mockImplementation(() => ({ $disconnect: vi.fn() }));

    const { getPrismaClient } = await loadPrismaModule({ PrismaClientMock, logLevel: "trace" });
    getPrismaClient();

    expect(PrismaClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
    );
  });

  it("uses minimal logging for other log levels (e.g. 'warn')", async () => {
    const PrismaClientMock = vi.fn().mockImplementation(() => ({ $disconnect: vi.fn() }));

    const { getPrismaClient } = await loadPrismaModule({ PrismaClientMock, logLevel: "warn" });
    getPrismaClient();

    expect(PrismaClientMock).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["warn", "error"] }),
    );
  });

  it("disconnectPrisma disconnects the cached client and clears it so the next call constructs a new instance", async () => {
    const disconnectMock = vi.fn().mockResolvedValue(undefined);
    const PrismaClientMock = vi.fn().mockImplementation(() => ({ $disconnect: disconnectMock }));

    const { getPrismaClient, disconnectPrisma } = await loadPrismaModule({ PrismaClientMock });

    const client1 = getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);

    const client2 = getPrismaClient();

    expect(PrismaClientMock).toHaveBeenCalledTimes(2);
    expect(client2).not.toBe(client1);
  });

  it("disconnectPrisma is a no-op when no client has been constructed yet", async () => {
    const PrismaClientMock = vi.fn().mockImplementation(() => ({ $disconnect: vi.fn() }));

    const { disconnectPrisma } = await loadPrismaModule({ PrismaClientMock });

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(PrismaClientMock).not.toHaveBeenCalled();
  });
});
