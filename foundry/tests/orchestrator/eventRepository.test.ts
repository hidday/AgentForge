import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "STATE_CHANGED",
    source: "orchestrator",
    payloadJson: { from: "Todo", to: "Planning" },
    createdAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makePrisma() {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  } as unknown as PrismaClient;
}

describe("EventRepository", () => {
  it("create() defaults payloadJson to an empty object when omitted", async () => {
    const prisma = makePrisma();
    (prisma.aiEvent.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeRow({ payloadJson: {} }),
    );
    const repo = new EventRepository(prisma);

    const result = await repo.create({ runId: "run-1", eventType: "STATE_CHANGED", source: "orchestrator" });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ payloadJson: {} }),
    });
    expect(result.id).toBe("event-1");
  });

  it("create() forwards a provided payloadJson unchanged", async () => {
    const prisma = makePrisma();
    const payload = { from: "Todo", to: "Planning" };
    (prisma.aiEvent.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeRow({ payloadJson: payload }),
    );
    const repo = new EventRepository(prisma);

    const result = await repo.create({
      runId: "run-1",
      eventType: "STATE_CHANGED",
      source: "orchestrator",
      payloadJson: payload,
    });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ payloadJson: payload }),
    });
    expect(result.payloadJson).toEqual(payload);
  });

  it("findByRunId() orders events by createdAt ascending and maps every row", async () => {
    const prisma = makePrisma();
    (prisma.aiEvent.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      makeRow({ id: "e1" }),
      makeRow({ id: "e2" }),
    ]);
    const repo = new EventRepository(prisma);

    const result = await repo.findByRunId("run-1");

    expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(result.map((e) => e.id)).toEqual(["e1", "e2"]);
  });

  it("findByRunId() returns an empty array when the run has no events", async () => {
    const prisma = makePrisma();
    (prisma.aiEvent.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new EventRepository(prisma);

    expect(await repo.findByRunId("run-1")).toEqual([]);
  });
});
