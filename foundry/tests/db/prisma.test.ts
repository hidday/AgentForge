import { describe, it, expect, vi, beforeEach } from "vitest";

// prisma.ts keeps a module-level singleton, so every test resets the module
// registry and re-imports it fresh to get an isolated instance. The mocks
// below are re-declared (via vi.doMock, not hoisted vi.mock) inside each test
// so each test can control the env / adapter behaviour independently.

function mockPrismaClientModule() {
  const instances: unknown[] = [];
  class MockPrismaClient {
    public opts: unknown;
    public $disconnect = vi.fn().mockResolvedValue(undefined);
    constructor(opts: unknown) {
      this.opts = opts;
      instances.push(this);
    }
  }
  return { instances, MockPrismaClient };
}

function mockAdapterModule() {
  const calls: unknown[] = [];
  class MockPrismaPg {
    public config: unknown;
    constructor(config: unknown) {
      this.config = config;
      calls.push(config);
    }
  }
  return { calls, MockPrismaPg };
}

describe("db/prisma.getPrismaClient", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doUnmock("../../src/generated/prisma/client.js");
    vi.doUnmock("@prisma/adapter-pg");
    vi.doUnmock("../../src/config/env.js");
  });

  it("constructs a PrismaClient with a PrismaPg adapter using env.DATABASE_URL, and a minimal log level by default", async () => {
    const { instances, MockPrismaClient } = mockPrismaClientModule();
    const { calls, MockPrismaPg } = mockAdapterModule();
    vi.doMock("../../src/generated/prisma/client.js", () => ({ PrismaClient: MockPrismaClient }));
    vi.doMock("@prisma/adapter-pg", () => ({ PrismaPg: MockPrismaPg }));
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://u:p@host:5432/db", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    const client = getPrismaClient();

    expect(instances).toHaveLength(1);
    expect(client).toBe(instances[0]);
    expect(calls[0]).toEqual({ connectionString: "postgresql://u:p@host:5432/db" });
    expect((client as InstanceType<typeof MockPrismaClient>).opts).toMatchObject({
      log: ["warn", "error"],
    });
    expect((client as InstanceType<typeof MockPrismaClient>).opts).toMatchObject({
      adapter: expect.any(MockPrismaPg),
    });
  });

  it("returns the same singleton instance on repeated calls", async () => {
    const { instances, MockPrismaClient } = mockPrismaClientModule();
    const { MockPrismaPg } = mockAdapterModule();
    vi.doMock("../../src/generated/prisma/client.js", () => ({ PrismaClient: MockPrismaClient }));
    vi.doMock("@prisma/adapter-pg", () => ({ PrismaPg: MockPrismaPg }));
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://u:p@host:5432/db", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient } = await import("../../src/db/prisma.js");
    const first = getPrismaClient();
    const second = getPrismaClient();

    expect(second).toBe(first);
    expect(instances).toHaveLength(1);
  });

  it.each(["debug", "trace"] as const)(
    "enables verbose query/info/warn/error logging when LOG_LEVEL is '%s'",
    async (level) => {
      const { instances, MockPrismaClient } = mockPrismaClientModule();
      const { MockPrismaPg } = mockAdapterModule();
      vi.doMock("../../src/generated/prisma/client.js", () => ({ PrismaClient: MockPrismaClient }));
      vi.doMock("@prisma/adapter-pg", () => ({ PrismaPg: MockPrismaPg }));
      vi.doMock("../../src/config/env.js", () => ({
        env: { DATABASE_URL: "postgresql://u:p@host:5432/db", LOG_LEVEL: level },
      }));

      const { getPrismaClient } = await import("../../src/db/prisma.js");
      getPrismaClient();

      expect((instances[0] as InstanceType<typeof MockPrismaClient>).opts).toMatchObject({
        log: ["query", "info", "warn", "error"],
      });
    },
  );

  it.each(["warn", "error", "fatal"] as const)(
    "keeps minimal warn/error logging when LOG_LEVEL is '%s'",
    async (level) => {
      const { instances, MockPrismaClient } = mockPrismaClientModule();
      const { MockPrismaPg } = mockAdapterModule();
      vi.doMock("../../src/generated/prisma/client.js", () => ({ PrismaClient: MockPrismaClient }));
      vi.doMock("@prisma/adapter-pg", () => ({ PrismaPg: MockPrismaPg }));
      vi.doMock("../../src/config/env.js", () => ({
        env: { DATABASE_URL: "postgresql://u:p@host:5432/db", LOG_LEVEL: level },
      }));

      const { getPrismaClient } = await import("../../src/db/prisma.js");
      getPrismaClient();

      expect((instances[0] as InstanceType<typeof MockPrismaClient>).opts).toMatchObject({
        log: ["warn", "error"],
      });
    },
  );
});

describe("db/prisma.disconnectPrisma", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("disconnects and clears the singleton so the next getPrismaClient call creates a new instance", async () => {
    const { instances, MockPrismaClient } = mockPrismaClientModule();
    const { MockPrismaPg } = mockAdapterModule();
    vi.doMock("../../src/generated/prisma/client.js", () => ({ PrismaClient: MockPrismaClient }));
    vi.doMock("@prisma/adapter-pg", () => ({ PrismaPg: MockPrismaPg }));
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://u:p@host:5432/db", LOG_LEVEL: "info" },
    }));

    const { getPrismaClient, disconnectPrisma } = await import("../../src/db/prisma.js");
    const first = getPrismaClient();

    await disconnectPrisma();

    expect((first as InstanceType<typeof MockPrismaClient>).$disconnect).toHaveBeenCalledTimes(1);

    const second = getPrismaClient();
    expect(second).not.toBe(first);
    expect(instances).toHaveLength(2);
  });

  it("is a no-op when no client has been created yet", async () => {
    vi.doMock("../../src/generated/prisma/client.js", () => ({
      PrismaClient: vi.fn(),
    }));
    vi.doMock("@prisma/adapter-pg", () => ({ PrismaPg: vi.fn() }));
    vi.doMock("../../src/config/env.js", () => ({
      env: { DATABASE_URL: "postgresql://u:p@host:5432/db", LOG_LEVEL: "info" },
    }));

    const { disconnectPrisma } = await import("../../src/db/prisma.js");
    await expect(disconnectPrisma()).resolves.toBeUndefined();
  });
});
