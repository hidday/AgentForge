import { describe, it, expect, vi, beforeEach } from "vitest";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";

describe("IdempotencyRepository", () => {
  let processedEvent: { create: ReturnType<typeof vi.fn> };
  let repo: IdempotencyRepository;

  beforeEach(() => {
    processedEvent = { create: vi.fn() };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    repo = new IdempotencyRepository({ processedEvent } as any);
  });

  it("returns true and records the event when it is seen for the first time", async () => {
    processedEvent.create.mockResolvedValue({});
    const result = await repo.tryMarkProcessed("github", "evt-1");
    expect(processedEvent.create).toHaveBeenCalledWith({
      data: { source: "github", externalEventId: "evt-1" },
    });
    expect(result).toBe(true);
  });

  it("returns false on a unique-constraint violation (duplicate event)", async () => {
    const err = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    processedEvent.create.mockRejectedValue(err);
    const result = await repo.tryMarkProcessed("github", "evt-1");
    expect(result).toBe(false);
  });

  it("rethrows errors that are not a P2002 unique-constraint violation", async () => {
    const err = Object.assign(new Error("connection lost"), { code: "P1001" });
    processedEvent.create.mockRejectedValue(err);
    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toThrow("connection lost");
  });

  it("rethrows non-Error rejections unchanged", async () => {
    processedEvent.create.mockRejectedValue("some string failure");
    await expect(repo.tryMarkProcessed("github", "evt-1")).rejects.toBe("some string failure");
  });
});
