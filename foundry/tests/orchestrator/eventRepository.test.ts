import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "STATE_CHANGED",
    source: "system",
    payloadJson: { a: 1 },
    createdAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makePrisma() {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  };
}

describe("EventRepository", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: EventRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new EventRepository(prisma as never);
  });

  it("create() defaults payloadJson to {} when omitted", async () => {
    prisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: {} }));

    await repo.create({ runId: "run-1", eventType: "STATE_CHANGED", source: "system" });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        eventType: "STATE_CHANGED",
        source: "system",
        payloadJson: {},
      },
    });
  });

  it("create() forwards an explicit payloadJson instead of defaulting", async () => {
    prisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: { a: 1 } }));

    await repo.create({
      runId: "run-1",
      eventType: "STATE_CHANGED",
      source: "system",
      payloadJson: { a: 1 },
    });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ payloadJson: { a: 1 } }),
    });
  });

  it("findByRunId() orders events oldest first", async () => {
    prisma.aiEvent.findMany.mockResolvedValue([makeRow()]);

    const events = await repo.findByRunId("run-1");

    expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(events).toHaveLength(1);
  });
});
