import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "PLAN_CREATED",
    source: "orchestrator",
    payloadJson: {},
    createdAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makeFakePrisma() {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  };
}

describe("EventRepository.create", () => {
  it("creates an event, defaulting payloadJson to an empty object when omitted", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiEvent.create.mockResolvedValue(makeRow());
    const repo = new EventRepository(fakePrisma as unknown as PrismaClient);

    const event = await repo.create({
      runId: "run-1",
      eventType: "PLAN_CREATED",
      source: "orchestrator",
    });

    expect(fakePrisma.aiEvent.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "orchestrator",
        payloadJson: {},
      },
    });
    expect(event.id).toBe("event-1");
  });

  it("passes through an explicit payloadJson", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: { note: "hi" } }));
    const repo = new EventRepository(fakePrisma as unknown as PrismaClient);

    await repo.create({
      runId: "run-1",
      eventType: "PLAN_CREATED",
      source: "orchestrator",
      payloadJson: { note: "hi" },
    });

    expect(fakePrisma.aiEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ payloadJson: { note: "hi" } }),
    });
  });
});

describe("EventRepository.findByRunId", () => {
  it("returns events for a run in ascending creation order", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiEvent.findMany.mockResolvedValue([makeRow(), makeRow({ id: "event-2" })]);
    const repo = new EventRepository(fakePrisma as unknown as PrismaClient);

    const events = await repo.findByRunId("run-1");

    expect(fakePrisma.aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(events).toHaveLength(2);
  });

  it("returns an empty array when the run has no events", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiEvent.findMany.mockResolvedValue([]);
    const repo = new EventRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findByRunId("run-1")).toEqual([]);
  });
});
