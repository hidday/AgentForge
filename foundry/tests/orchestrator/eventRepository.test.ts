import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function makeRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "STATE_CHANGED",
    source: "orchestrator",
    payloadJson: { from: "Todo", to: "Planning" },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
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
  describe("create", () => {
    it("defaults payloadJson to {} when omitted", async () => {
      const prisma = makePrisma();
      const row = makeRow({ payloadJson: {} });
      prisma.aiEvent.create.mockResolvedValue(row);
      const repo = new EventRepository(prisma as never);

      const result = await repo.create({
        runId: "run-1",
        eventType: "STATE_CHANGED",
        source: "orchestrator",
      });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "STATE_CHANGED",
          source: "orchestrator",
          payloadJson: {},
        },
      });
      expect(result.payloadJson).toEqual({});
    });

    it("forwards a provided payloadJson and maps the created row", async () => {
      const prisma = makePrisma();
      const payload = { skillIds: ["s1", "s2"] };
      const row = makeRow({ eventType: "SKILL_INJECTION", payloadJson: payload });
      prisma.aiEvent.create.mockResolvedValue(row);
      const repo = new EventRepository(prisma as never);

      const result = await repo.create({
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: payload,
      });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: payload,
        },
      });
      expect(result.payloadJson).toEqual(payload);
      expect(result.id).toBe("event-1");
    });
  });

  describe("findByRunId", () => {
    it("queries by runId ordered by createdAt asc and maps every row", async () => {
      const prisma = makePrisma();
      const rows = [makeRow({ id: "e1" }), makeRow({ id: "e2", eventType: "SKILL_DISTILLATION" })];
      prisma.aiEvent.findMany.mockResolvedValue(rows);
      const repo = new EventRepository(prisma as never);

      const result = await repo.findByRunId("run-1");

      expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "asc" },
      });
      expect(result).toHaveLength(2);
      expect(result[1].eventType).toBe("SKILL_DISTILLATION");
    });

    it("returns an empty array when the run has no events", async () => {
      const prisma = makePrisma();
      prisma.aiEvent.findMany.mockResolvedValue([]);
      const repo = new EventRepository(prisma as never);

      const result = await repo.findByRunId("run-empty");

      expect(result).toEqual([]);
    });
  });
});
