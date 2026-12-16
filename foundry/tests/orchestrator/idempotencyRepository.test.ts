import { describe, it, expect, vi, beforeEach } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function buildPrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository", () => {
  let prisma: ReturnType<typeof buildPrisma>;
  let repo: IdempotencyRepository;

  beforeEach(() => {
    prisma = buildPrisma();
    repo = new IdempotencyRepository(prisma as never);
  });

  describe("tryMarkProcessed", () => {
    it("returns true and creates a record when the event is seen for the first time", async () => {
      prisma.processedEvent.create.mockResolvedValue({
        id: "pe-1",
        source: "linear",
        externalEventId: "evt-1",
      });

      const result = await repo.tryMarkProcessed("linear", "evt-1");

      expect(prisma.processedEvent.create).toHaveBeenCalledWith({
        data: { source: "linear", externalEventId: "evt-1" },
      });
      expect(result).toBe(true);
    });

    it("returns false when the unique constraint is violated (P2002 duplicate)", async () => {
      const dupError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      prisma.processedEvent.create.mockRejectedValue(dupError);

      const result = await repo.tryMarkProcessed("linear", "evt-1");

      expect(result).toBe(false);
    });

    it("re-throws any error that is not a P2002 unique-constraint violation", async () => {
      const otherError = Object.assign(new Error("Connection refused"), { code: "P1001" });
      prisma.processedEvent.create.mockRejectedValue(otherError);

      await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow(
        "Connection refused",
      );
    });

    it("re-throws a plain Error with no 'code' property", async () => {
      const plainError = new Error("totally unexpected");
      prisma.processedEvent.create.mockRejectedValue(plainError);

      await expect(repo.tryMarkProcessed("github", "evt-2")).rejects.toThrow(
        "totally unexpected",
      );
    });

    it("re-throws a non-Error rejection value as-is", async () => {
      prisma.processedEvent.create.mockRejectedValue("a string rejection");

      await expect(repo.tryMarkProcessed("github", "evt-3")).rejects.toBe("a string rejection");
    });
  });
});
