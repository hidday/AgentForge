import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrismaMock() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  } as unknown as PrismaClient & {
    processedEvent: { create: ReturnType<typeof vi.fn> };
  };
}

describe("IdempotencyRepository.tryMarkProcessed", () => {
  it("returns true and records the event when it has not been seen before", async () => {
    const prisma = makePrismaMock();
    prisma.processedEvent.create.mockResolvedValue({
      source: "linear",
      externalEventId: "evt-1",
    });
    const repo = new IdempotencyRepository(prisma);

    const result = await repo.tryMarkProcessed("linear", "evt-1");

    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "linear", externalEventId: "evt-1" },
    });
    expect(result).toBe(true);
  });

  it("returns false on a unique-constraint violation (P2002), treating it as a duplicate", async () => {
    const prisma = makePrismaMock();
    const duplicateError = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
    });
    prisma.processedEvent.create.mockRejectedValue(duplicateError);
    const repo = new IdempotencyRepository(prisma);

    const result = await repo.tryMarkProcessed("linear", "evt-1");

    expect(result).toBe(false);
  });

  it("rethrows errors that are not P2002 unique-constraint violations", async () => {
    const prisma = makePrismaMock();
    const otherError = Object.assign(new Error("Connection lost"), { code: "P1001" });
    prisma.processedEvent.create.mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("Connection lost");
  });

  it("rethrows plain errors without a code property", async () => {
    const prisma = makePrismaMock();
    prisma.processedEvent.create.mockRejectedValue(new Error("boom"));
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("boom");
  });

  it("rethrows non-Error rejections unchanged", async () => {
    const prisma = makePrismaMock();
    prisma.processedEvent.create.mockRejectedValue("not an error");
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toBe("not an error");
  });
});
