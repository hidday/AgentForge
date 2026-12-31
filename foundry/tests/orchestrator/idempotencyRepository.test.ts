import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeFakePrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository.tryMarkProcessed", () => {
  it("returns true when the event is recorded for the first time", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.processedEvent.create.mockResolvedValue({});
    const repo = new IdempotencyRepository(fakePrisma as unknown as PrismaClient);

    const result = await repo.tryMarkProcessed("github", "evt-1");

    expect(fakePrisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "github", externalEventId: "evt-1" },
    });
    expect(result).toBe(true);
  });

  it("returns false on a unique-constraint violation (duplicate event)", async () => {
    const fakePrisma = makeFakePrisma();
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    fakePrisma.processedEvent.create.mockRejectedValue(duplicateError);
    const repo = new IdempotencyRepository(fakePrisma as unknown as PrismaClient);

    const result = await repo.tryMarkProcessed("github", "evt-1");

    expect(result).toBe(false);
  });

  it("rethrows errors that are not a P2002 unique-constraint violation", async () => {
    const fakePrisma = makeFakePrisma();
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    fakePrisma.processedEvent.create.mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(fakePrisma as unknown as PrismaClient);

    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toThrow("connection lost");
  });

  it("rethrows non-Error rejections unchanged", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.processedEvent.create.mockRejectedValue("some string failure");
    const repo = new IdempotencyRepository(fakePrisma as unknown as PrismaClient);

    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toBe("some string failure");
  });
});
