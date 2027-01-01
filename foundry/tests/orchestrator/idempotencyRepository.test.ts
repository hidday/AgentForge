import { describe, it, expect, vi, beforeEach } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function makePrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository.tryMarkProcessed", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: IdempotencyRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new IdempotencyRepository(prisma as never);
  });

  it("returns true when the event is recorded for the first time", async () => {
    prisma.processedEvent.create.mockResolvedValue({});

    const result = await repo.tryMarkProcessed("github", "evt-1");

    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "github", externalEventId: "evt-1" },
    });
    expect(result).toBe(true);
  });

  it("returns false when the event was already processed (unique constraint violation)", async () => {
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    prisma.processedEvent.create.mockRejectedValue(duplicateError);

    const result = await repo.tryMarkProcessed("github", "evt-1");

    expect(result).toBe(false);
  });

  it("rethrows errors that are not a P2002 unique constraint violation", async () => {
    const otherError = Object.assign(new Error("Connection lost"), { code: "P1001" });
    prisma.processedEvent.create.mockRejectedValue(otherError);

    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toThrow("Connection lost");
  });

  it("rethrows errors that have no error code at all", async () => {
    prisma.processedEvent.create.mockRejectedValue(new Error("boom"));

    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toThrow("boom");
  });
});
