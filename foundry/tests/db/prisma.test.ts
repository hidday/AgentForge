import { describe, it, expect, vi, beforeEach } from "vitest";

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

describe("prisma client singleton", () => {
  beforeEach(() => {
    vi.resetModules();
    PrismaClientMock.mockClear();
    PrismaPgMock.mockClear();
    disconnectMock.mockClear();
  });

  it("returns the same PrismaClient instance on repeated calls (singleton behavior)", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(first).toBe(second);
    expect(PrismaClientMock).toHaveBeenCalledTimes(1);
  });

  it("configures the pg adapter with the connection string from env", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://custom:5432/db", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    getPrismaClient();

    expect(PrismaPgMock).toHaveBeenCalledWith({ connectionString: "postgresql://custom:5432/db" });
  });

  it.each(["debug", "trace"] as const)(
    "enables verbose query logging when LOG_LEVEL is %s",
    async (level) => {
      vi.doMock("../../src/config/env.js", () => ({
        env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: level },
      }));

      const { getPrismaClient } = await import("../../src/db/prisma.js");
      getPrismaClient();

      expect(PrismaClientMock).toHaveBeenCalledWith(
        expect.objectContaining({ log: ["query", "info", "warn", "error"] }),
      );
    },
  );

  it.each(["info", "warn", "error", "fatal"] as const)(
    "uses minimal logging when LOG_LEVEL is %s",
    async (level) => {
      vi.doMock("../../src/config/env.js", () => ({
        env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: level },
      }));

      const { getPrismaClient } = await import("../../src/db/prisma.js");
      getPrismaClient();

      expect(PrismaClientMock).toHaveBeenCalledWith(
        expect.objectContaining({ log: ["warn", "error"] }),
      );
    },
  );

  it("disconnects the existing client and resets the singleton so the next call constructs a new one", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");

    const first = getPrismaClient();
    await disconnectPrisma();

    expect(disconnectMock).toHaveBeenCalledTimes(1);

    const second = getPrismaClient();

    expect(PrismaClientMock).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
  });

  it("disconnectPrisma is a no-op when no client has been created yet", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://test:test@localhost:5432/test", LOG_LEVEL: "info" },
    }));

    const { disconnectPrisma } = await import("../../src/db/prisma.js");

    await expect(disconnectPrisma()).resolves.toBeUndefined();
    expect(disconnectMock).not.toHaveBeenCalled();
  });
});
