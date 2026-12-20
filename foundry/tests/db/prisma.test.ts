import { describe, it, expect, vi, beforeEach } from "vitest";

const disconnectMock = vi.fn().mockResolvedValue(undefined);
const PrismaClientCtor = vi.fn();
vi.mock("../../src/generated/prisma/client.js", () => ({
  PrismaClient: class {
    $disconnect = disconnectMock;
    constructor(opts: unknown) {
      PrismaClientCtor(opts);
    }
  },
}));

const PrismaPgCtor = vi.fn();
vi.mock("@prisma/adapter-pg", () => ({
  PrismaPg: class {
    constructor(opts: unknown) {
      PrismaPgCtor(opts);
    }
  },
}));

let mockLogLevel = "info";
vi.mock("../../src/config/env.js", () => ({
  get env() {
    return {
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      LOG_LEVEL: mockLogLevel,
    };
  },
}));

beforeEach(() => {
  vi.resetModules();
  PrismaClientCtor.mockClear();
  PrismaPgCtor.mockClear();
  disconnectMock.mockClear();
  mockLogLevel = "info";
});

describe("getPrismaClient", () => {
  it("creates a PrismaClient backed by a PrismaPg adapter using DATABASE_URL", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(PrismaPgCtor).toHaveBeenCalledWith({
      connectionString: "postgresql://test:test@localhost:5432/test",
    });
    expect(PrismaClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["warn", "error"] }),
    );
  });

  it("returns the cached singleton on subsequent calls instead of constructing again", async () => {
    const { getPrismaClient } = await import("../../src/db/prisma.js");
    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(second).toBe(first);
    expect(PrismaClientCtor).toHaveBeenCalledTimes(1);
  });

  it("enables verbose query logging when LOG_LEVEL is debug", async () => {
    mockLogLevel = "debug";
    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(PrismaClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
    );
  });

  it("enables verbose query logging when LOG_LEVEL is trace", async () => {
    mockLogLevel = "trace";
    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(PrismaClientCtor).toHaveBeenCalledWith(
      expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
    );
  });
});

describe("disconnectPrisma", () => {
  it("disconnects the active client and clears the singleton so the next call creates a new one", async () => {
    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");
    const first = getPrismaClient();

    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);

    const second = getPrismaClient();
    expect(second).not.toBe(first);
    expect(PrismaClientCtor).toHaveBeenCalledTimes(2);
  });

  it("is a no-op when there is no active client", async () => {
    const { disconnectPrisma } = await import("../../src/db/prisma.js");
    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMock).not.toHaveBeenCalled();
  });
});
