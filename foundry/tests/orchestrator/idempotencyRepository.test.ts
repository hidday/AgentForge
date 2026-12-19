import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function makePrismaMock() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  } as unknown as PrismaClient;
}

describe("IdempotencyRepository", () => {
  describe("tryMarkProcessed", () => {
    it("returns true when the event is recorded for the first time", async () => {
      const prisma = makePrismaMock();
      (prisma.processedEvent.create as ReturnType<typeof vi.fn>).mockResolvedValue({});
      const repo = new IdempotencyRepository(prisma);

      const result = await repo.tryMarkProcessed("linear", "evt-1");

      expect(prisma.processedEvent.create).toHaveBeenCalledWith({
        data: { source: "linear", externalEventId: "evt-1" },
      });
      expect(result).toBe(true);
    });

    it("returns false when the event is a duplicate (Prisma unique constraint P2002)", async () => {
      const prisma = makePrismaMock();
      const duplicateError = Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
      });
      (prisma.processedEvent.create as ReturnType<typeof vi.fn>).mockRejectedValue(
        duplicateError,
      );
      const repo = new IdempotencyRepository(prisma);

      const result = await repo.tryMarkProcessed("linear", "evt-1");

      expect(result).toBe(false);
    });

    it("rethrows an Error without a code property", async () => {
      const prisma = makePrismaMock();
      const unrelatedError = new Error("connection refused");
      (prisma.processedEvent.create as ReturnType<typeof vi.fn>).mockRejectedValue(
        unrelatedError,
      );
      const repo = new IdempotencyRepository(prisma);

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow(
        "connection refused",
      );
    });

    it("rethrows an Error whose code is a different Prisma error code", async () => {
      const prisma = makePrismaMock();
      const otherError = Object.assign(new Error("Foreign key violation"), { code: "P2003" });
      (prisma.processedEvent.create as ReturnType<typeof vi.fn>).mockRejectedValue(otherError);
      const repo = new IdempotencyRepository(prisma);

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toMatchObject({
        code: "P2003",
      });
    });

    it("rethrows a non-Error thrown value unchanged", async () => {
      const prisma = makePrismaMock();
      (prisma.processedEvent.create as ReturnType<typeof vi.fn>).mockRejectedValue(
        "not an Error instance",
      );
      const repo = new IdempotencyRepository(prisma);

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toBe(
        "not an Error instance",
      );
    });
  });
});
