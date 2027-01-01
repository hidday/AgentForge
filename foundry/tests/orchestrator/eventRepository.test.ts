import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "PLAN_CREATED",
    source: "system",
    payloadJson: {},
    createdAt: new Date("2024-01-01"),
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

  describe("create", () => {
    it("defaults payloadJson to an empty object when omitted", async () => {
      prisma.aiEvent.create.mockResolvedValue(makeRow());

      await repo.create({ runId: "run-1", eventType: "PLAN_CREATED", source: "system" });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "PLAN_CREATED",
          source: "system",
          payloadJson: {},
        },
      });
    });

    it("passes through a given payloadJson", async () => {
      prisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: { note: "hi" } }));

      const event = await repo.create({
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "system",
        payloadJson: { note: "hi" },
      });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ payloadJson: { note: "hi" } }),
      });
      expect(event.payloadJson).toEqual({ note: "hi" });
    });
  });

  describe("findByRunId", () => {
    it("returns events ordered chronologically (ascending)", async () => {
      prisma.aiEvent.findMany.mockResolvedValue([makeRow(), makeRow({ id: "event-2" })]);

      const events = await repo.findByRunId("run-1");

      expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "asc" },
      });
      expect(events).toHaveLength(2);
    });

    it("returns an empty array when there are no events", async () => {
      prisma.aiEvent.findMany.mockResolvedValue([]);

      const events = await repo.findByRunId("run-empty");

      expect(events).toEqual([]);
    });
  });
});
