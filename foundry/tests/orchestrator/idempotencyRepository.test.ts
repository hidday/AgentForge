import { describe, it, expect, vi, beforeEach } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function makePrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: IdempotencyRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new IdempotencyRepository(prisma as never);
  });

  it("tryMarkProcessed() returns true the first time an event is seen", async () => {
    prisma.processedEvent.create.mockResolvedValue({});

    const result = await repo.tryMarkProcessed("linear", "evt-1");

    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "linear", externalEventId: "evt-1" },
    });
    expect(result).toBe(true);
  });

  it("tryMarkProcessed() returns false on a unique-constraint violation (duplicate event)", async () => {
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    prisma.processedEvent.create.mockRejectedValue(duplicateError);

    const result = await repo.tryMarkProcessed("linear", "evt-1");

    expect(result).toBe(false);
  });

  it("tryMarkProcessed() rethrows errors that are not a P2002 duplicate", async () => {
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    prisma.processedEvent.create.mockRejectedValue(otherError);

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("connection lost");
  });

  it("tryMarkProcessed() rethrows errors with no code property at all", async () => {
    prisma.processedEvent.create.mockRejectedValue(new Error("boom"));

    await expect(repo.tryMarkProcessed("linear", "evt-1")).rejects.toThrow("boom");
  });
});
