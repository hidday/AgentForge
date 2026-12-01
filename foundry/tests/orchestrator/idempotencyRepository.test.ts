import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function buildPrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository.tryMarkProcessed", () => {
  it("returns true and records the event when it has not been seen before", async () => {
    const prisma = buildPrisma();
    prisma.processedEvent.create.mockResolvedValue({
      id: "1",
      source: "linear",
      externalEventId: "evt-1",
      createdAt: new Date(),
    });
    const repo = new IdempotencyRepository(prisma as never);

    const result = await repo.tryMarkProcessed("linear", "evt-1");

    expect(result).toBe(true);
    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "linear", externalEventId: "evt-1" },
    });
  });

  it("returns false (without throwing) when the event is a duplicate (Prisma P2002 unique violation)", async () => {
    const prisma = buildPrisma();
    const uniqueViolation = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
    });
    prisma.processedEvent.create.mockRejectedValue(uniqueViolation);
    const repo = new IdempotencyRepository(prisma as never);

    const result = await repo.tryMarkProcessed("linear", "evt-dup");

    expect(result).toBe(false);
  });

  it("rethrows an Error that has a `code` property other than P2002", async () => {
    const prisma = buildPrisma();
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    prisma.processedEvent.create.mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(prisma as never);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("connection lost");
  });

  it("rethrows an Error with no `code` property at all", async () => {
    const prisma = buildPrisma();
    prisma.processedEvent.create.mockRejectedValue(new Error("boom"));
    const repo = new IdempotencyRepository(prisma as never);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("boom");
  });

  it("rethrows a thrown value that is not an Error instance at all", async () => {
    const prisma = buildPrisma();
    prisma.processedEvent.create.mockRejectedValue("a plain string failure");
    const repo = new IdempotencyRepository(prisma as never);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toBe("a plain string failure");
  });
});
