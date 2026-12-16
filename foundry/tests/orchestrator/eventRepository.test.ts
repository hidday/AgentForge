import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function buildPrisma() {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  };
}

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "orchestrator",
    payloadJson: { from: "Todo", to: "Planning" },
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("EventRepository", () => {
  let prisma: ReturnType<typeof buildPrisma>;
  let repo: EventRepository;

  beforeEach(() => {
    prisma = buildPrisma();
    repo = new EventRepository(prisma as never);
  });

  describe("create", () => {
    it("creates an event with the given payloadJson and maps the result", async () => {
      prisma.aiEvent.create.mockResolvedValue(makeRow());

      const result = await repo.create({
        runId: "run-1",
        eventType: "RUN_REQUESTED",
        source: "orchestrator",
        payloadJson: { from: "Todo", to: "Planning" },
      });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "RUN_REQUESTED",
          source: "orchestrator",
          payloadJson: { from: "Todo", to: "Planning" },
        },
      });
      expect(result.id).toBe("event-1");
      expect(result.eventType).toBe("RUN_REQUESTED");
    });

    it("defaults payloadJson to an empty object when omitted", async () => {
      prisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: {} }));

      await repo.create({
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "planner-agent",
      });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "PLAN_CREATED",
          source: "planner-agent",
          payloadJson: {},
        },
      });
    });
  });

  describe("findByRunId", () => {
    it("queries events for the run ordered ascending by createdAt and maps each row", async () => {
      prisma.aiEvent.findMany.mockResolvedValue([makeRow({ id: "e1" }), makeRow({ id: "e2" })]);

      const result = await repo.findByRunId("run-1");

      expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "asc" },
      });
      expect(result.map((r) => r.id)).toEqual(["e1", "e2"]);
    });

    it("returns an empty array when the run has no events", async () => {
      prisma.aiEvent.findMany.mockResolvedValue([]);

      const result = await repo.findByRunId("run-2");

      expect(result).toEqual([]);
    });
  });
});
