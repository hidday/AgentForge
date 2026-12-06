import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const disconnectMock = vi.fn().mockResolvedValue(undefined);
const PrismaClientMock = vi.fn().mockImplementation((options: unknown) => ({
  __options: options,
  $disconnect: disconnectMock,
}));
const PrismaPgMock = vi.fn().mockImplementation((options: unknown) => ({ __adapterOptions: options }));

vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: PrismaClientMock,
}));
vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: PrismaPgMock,
}));

describe("db/prisma", () => {
  beforeEach(() => {
    vi.resetModules();
    PrismaClientMock.mockClear();
    PrismaPgMock.mockClear();
    disconnectMock.mockClear();
  });

  afterEach(() => {
    vi.doUnmock("../../src/config/env.js");
  });

  it("getPrismaClient constructs a PrismaClient using the adapter and DATABASE_URL", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "info" },
    }));
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const client = getPrismaClient();

    expect(client).toBeDefined();
    expect(PrismaPgMock).toHaveBeenCalledWith({ connectionString: "postgresql://a:b@host/db" });
    expect(PrismaClientMock).toHaveBeenCalledTimes(1);
    const options = PrismaClientMock.mock.calls[0]![0] as { log: string[] };
    expect(options.log).toEqual(["warn", "error"]);
  });

  it("getPrismaClient returns the same singleton instance on repeated calls", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "info" },
    }));
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(second).toBe(first);
    expect(PrismaClientMock).toHaveBeenCalledTimes(1);
  });

  it("passes verbose query logging when LOG_LEVEL is 'debug'", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "debug" },
    }));
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    const options = PrismaClientMock.mock.calls[0]![0] as { log: string[] };
    expect(options.log).toEqual(["query", "info", "warn", "error"]);
  });

  it("passes verbose query logging when LOG_LEVEL is 'trace'", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "trace" },
    }));
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    const options = PrismaClientMock.mock.calls[0]![0] as { log: string[] };
    expect(options.log).toEqual(["query", "info", "warn", "error"]);
  });

  it("passes minimal logging for LOG_LEVEL values other than debug/trace", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "warn" },
    }));
    const { getPrismaClient } = await import("../../src/db/prisma.js");

    getPrismaClient();

    const options = PrismaClientMock.mock.calls[0]![0] as { log: string[] };
    expect(options.log).toEqual(["warn", "error"]);
  });

  it("disconnectPrisma disconnects the current instance and resets the singleton", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "info" },
    }));
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);
    expect(disconnectMock.mock.instances[0]).toBe(first);

    const second = getPrismaClient();
    expect(second).not.toBe(first);
    expect(PrismaClientMock).toHaveBeenCalledTimes(2);
  });

  it("disconnectPrisma is a no-op when no client has been constructed yet", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://a:b@host/db", LOG_LEVEL: "info" },
    }));
    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMock).not.toHaveBeenCalled();
  });
});
