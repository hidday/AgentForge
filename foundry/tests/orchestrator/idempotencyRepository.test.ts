import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function buildPrisma(create: ReturnType<typeof vi.fn>) {
  return { processedEvent: { create } } as unknown as PrismaClient;
}

describe("IdempotencyRepository", () => {
  it("returns true and records the event when it has not been seen before", async () => {
    const create = vi.fn().mockResolvedValue({ id: "1" });
    const repo = new IdempotencyRepository(buildPrisma(create));

    const result = await repo.tryMarkProcessed("linear", "evt-1");

    expect(result).toBe(true);
    expect(create).toHaveBeenCalledWith({ data: { source: "linear", externalEventId: "evt-1" } });
  });

  it("returns false on a unique constraint violation (duplicate event)", async () => {
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const create = vi.fn().mockRejectedValue(duplicateError);
    const repo = new IdempotencyRepository(buildPrisma(create));

    const result = await repo.tryMarkProcessed("github", "evt-2");

    expect(result).toBe(false);
  });

  it("rethrows errors that are not a P2002 duplicate violation", async () => {
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    const create = vi.fn().mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(buildPrisma(create));

    await expect(repo.tryMarkProcessed("github", "evt-3")).rejects.toThrow("connection lost");
  });

  it("rethrows non-Error rejections unchanged", async () => {
    const create = vi.fn().mockRejectedValue("some string failure");
    const repo = new IdempotencyRepository(buildPrisma(create));

    await expect(repo.tryMarkProcessed("github", "evt-4")).rejects.toBe("some string failure");
  });
});
