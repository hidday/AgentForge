import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(createImpl: () => unknown) {
  return {
    processedEvent: {
      create: vi.fn(createImpl),
    },
  } as unknown as PrismaClient;
}

describe("IdempotencyRepository.tryMarkProcessed", () => {
  it("returns true and records the event when it has not been seen before", async () => {
    const prisma = makePrisma(() => Promise.resolve({ id: "pe-1" }));
    const repo = new IdempotencyRepository(prisma);

    const result = await repo.tryMarkProcessed("linear", "evt-123");

    expect(result).toBe(true);
    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "linear", externalEventId: "evt-123" },
    });
  });

  it("returns false (does not throw) on a unique constraint violation (P2002), signalling a duplicate", async () => {
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const prisma = makePrisma(() => Promise.reject(duplicateError));
    const repo = new IdempotencyRepository(prisma);

    const result = await repo.tryMarkProcessed("linear", "evt-dup");

    expect(result).toBe(false);
  });

  it("re-throws errors that are not a P2002 unique-constraint violation", async () => {
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    const prisma = makePrisma(() => Promise.reject(otherError));
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("linear", "evt-err")).rejects.toThrow("connection lost");
  });

  it("re-throws errors that lack an error code entirely", async () => {
    const prisma = makePrisma(() => Promise.reject(new Error("generic failure")));
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("github", "evt-generic")).rejects.toThrow("generic failure");
  });
});
