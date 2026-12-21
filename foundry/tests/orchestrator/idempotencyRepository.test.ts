import { describe, it, expect, vi } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(overrides: { create: ReturnType<typeof vi.fn> }) {
  return {
    processedEvent: {
      create: overrides.create,
    },
  } as unknown as PrismaClient;
}

describe("IdempotencyRepository", () => {
  it("returns true when the event is newly recorded", async () => {
    const create = vi.fn().mockResolvedValue({ id: "pe-1", source: "linear", externalEventId: "e1" });
    const repo = new IdempotencyRepository(makePrisma({ create }));

    const result = await repo.tryMarkProcessed("linear", "e1");

    expect(result).toBe(true);
    expect(create).toHaveBeenCalledWith({
      data: { source: "linear", externalEventId: "e1" },
    });
  });

  it("returns false on a unique-constraint violation (duplicate event)", async () => {
    const dupError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const create = vi.fn().mockRejectedValue(dupError);
    const repo = new IdempotencyRepository(makePrisma({ create }));

    const result = await repo.tryMarkProcessed("linear", "e1");

    expect(result).toBe(false);
  });

  it("rethrows errors that are not a P2002 unique-constraint violation", async () => {
    const otherError = Object.assign(new Error("connection lost"), { code: "P1001" });
    const create = vi.fn().mockRejectedValue(otherError);
    const repo = new IdempotencyRepository(makePrisma({ create }));

    await expect(repo.tryMarkProcessed("linear", "e1")).rejects.toThrow("connection lost");
  });

  it("rethrows errors that have no code property at all", async () => {
    const plainError = new Error("totally different failure");
    const create = vi.fn().mockRejectedValue(plainError);
    const repo = new IdempotencyRepository(makePrisma({ create }));

    await expect(repo.tryMarkProcessed("github", "e2")).rejects.toThrow("totally different failure");
  });

  it("rethrows non-Error thrown values", async () => {
    const create = vi.fn().mockRejectedValue("a plain string rejection");
    const repo = new IdempotencyRepository(makePrisma({ create }));

    await expect(repo.tryMarkProcessed("github", "e3")).rejects.toBe("a plain string rejection");
  });
});
