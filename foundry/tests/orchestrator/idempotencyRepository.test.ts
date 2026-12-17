import { describe, it, expect, vi, beforeEach } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function makePrismaMock() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository", () => {
  let prisma: ReturnType<typeof makePrismaMock>;
  let repo: IdempotencyRepository;

  beforeEach(() => {
    prisma = makePrismaMock();
    repo = new IdempotencyRepository(prisma as never);
  });

  describe("tryMarkProcessed", () => {
    it("returns true and records the event when it has not been seen before", async () => {
      prisma.processedEvent.create.mockResolvedValue({
        source: "linear",
        externalEventId: "evt-1",
      });

      const result = await repo.tryMarkProcessed("linear", "evt-1");

      expect(prisma.processedEvent.create).toHaveBeenCalledWith({
        data: { source: "linear", externalEventId: "evt-1" },
      });
      expect(result).toBe(true);
    });

    it("returns false when the event is a duplicate (unique constraint P2002)", async () => {
      const duplicateError = Object.assign(new Error("Unique constraint failed"), {
        code: "P2002",
      });
      prisma.processedEvent.create.mockRejectedValue(duplicateError);

      const result = await repo.tryMarkProcessed("linear", "evt-1");

      expect(result).toBe(false);
    });

    it("rethrows errors that are not the P2002 unique-constraint violation", async () => {
      const otherError = Object.assign(new Error("Connection lost"), { code: "P1001" });
      prisma.processedEvent.create.mockRejectedValue(otherError);

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("Connection lost");
    });

    it("rethrows errors that have no code property at all", async () => {
      prisma.processedEvent.create.mockRejectedValue(new Error("boom"));

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("boom");
    });

    it("rethrows non-Error throwables", async () => {
      prisma.processedEvent.create.mockRejectedValue("some string failure");

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toBe("some string failure");
    });
  });
});
