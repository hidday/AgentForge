import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

function makePrisma() {
  return {
    processedEvent: {
      create: vi.fn(),
    },
  };
}

describe("IdempotencyRepository.tryMarkProcessed", () => {
  it("returns true and records the event on first sight", async () => {
    const prisma = makePrisma();
    prisma.processedEvent.create.mockResolvedValue({ id: "pe-1" });
    const repo = new IdempotencyRepository(prisma as never);

    const result = await repo.tryMarkProcessed("linear", "evt-123");

    expect(result).toBe(true);
    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "linear", externalEventId: "evt-123" },
    });
  });

  it("returns false (duplicate) when the unique constraint P2002 is violated", async () => {
    const prisma = makePrisma();
    const duplicateError = Object.assign(new Error("Unique constraint failed"), {
      code: "P2002",
    });
    prisma.processedEvent.create.mockRejectedValue(duplicateError);
    const repo = new IdempotencyRepository(prisma as never);

    const result = await repo.tryMarkProcessed("github", "evt-dup");

    expect(result).toBe(false);
  });

  it("rethrows errors that are not the P2002 duplicate-key error", async () => {
    const prisma = makePrisma();
    const otherError = Object.assign(new Error("connection refused"), { code: "P1001" });
    prisma.processedEvent.create.mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(prisma as never);

    await expect(repo.tryMarkProcessed("github", "evt-err")).rejects.toThrow(
      "connection refused",
    );
  });

  it("rethrows non-Error throwables untouched", async () => {
    const prisma = makePrisma();
    prisma.processedEvent.create.mockRejectedValue("not an Error instance");
    const repo = new IdempotencyRepository(prisma as never);

    await expect(repo.tryMarkProcessed("github", "evt-weird")).rejects.toBe(
      "not an Error instance",
    );
  });
});
