import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  } as unknown as PrismaClient;
}

describe("IdempotencyRepository", () => {
  it("tryMarkProcessed() returns true and records the event when it is new", async () => {
    const prisma = makePrisma();
    (prisma.processedEvent.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
    const repo = new IdempotencyRepository(prisma);

    const result = await repo.tryMarkProcessed("github", "evt-1");

    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "github", externalEventId: "evt-1" },
    });
    expect(result).toBe(true);
  });

  it("tryMarkProcessed() returns false on a unique-constraint violation (P2002), meaning a duplicate", async () => {
    const prisma = makePrisma();
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    (prisma.processedEvent.create as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(duplicateError);
    const repo = new IdempotencyRepository(prisma);

    const result = await repo.tryMarkProcessed("github", "evt-1");

    expect(result).toBe(false);
  });

  it("tryMarkProcessed() rethrows errors that are not a P2002 unique-constraint violation", async () => {
    const prisma = makePrisma();
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    (prisma.processedEvent.create as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toThrow("connection lost");
  });

  it("tryMarkProcessed() rethrows plain errors without a code property", async () => {
    const prisma = makePrisma();
    (prisma.processedEvent.create as unknown as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("boom"),
    );
    const repo = new IdempotencyRepository(prisma);

    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toThrow("boom");
  });
});
