import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "orchestrator",
    payloadJson: {},
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function buildPrisma() {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  };
}

describe("EventRepository.create", () => {
  it("defaults payloadJson to an empty object when omitted", async () => {
    const prisma = buildPrisma();
    prisma.aiEvent.create.mockResolvedValue(makeRow());
    const repo = new EventRepository(prisma as never);

    const result = await repo.create({
      runId: "run-1",
      eventType: "RUN_REQUESTED",
      source: "orchestrator",
    });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        eventType: "RUN_REQUESTED",
        source: "orchestrator",
        payloadJson: {},
      },
    });
    expect(result.id).toBe("event-1");
  });

  it("passes through an explicit payloadJson", async () => {
    const prisma = buildPrisma();
    prisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: { from: "Todo", to: "Planning" } }));
    const repo = new EventRepository(prisma as never);

    await repo.create({
      runId: "run-1",
      eventType: "RUN_REQUESTED",
      source: "orchestrator",
      payloadJson: { from: "Todo", to: "Planning" },
    });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ payloadJson: { from: "Todo", to: "Planning" } }),
    });
  });
});

describe("EventRepository.findByRunId", () => {
  it("queries events for the run ordered chronologically ascending", async () => {
    const prisma = buildPrisma();
    prisma.aiEvent.findMany.mockResolvedValue([makeRow(), makeRow({ id: "event-2" })]);
    const repo = new EventRepository(prisma as never);

    const result = await repo.findByRunId("run-1");

    expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(result).toHaveLength(2);
  });

  it("returns an empty array when the run has no events", async () => {
    const prisma = buildPrisma();
    prisma.aiEvent.findMany.mockResolvedValue([]);
    const repo = new EventRepository(prisma as never);

    expect(await repo.findByRunId("run-1")).toEqual([]);
  });
});
