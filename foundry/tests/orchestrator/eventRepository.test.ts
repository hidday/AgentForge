import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(overrides: {
  create?: ReturnType<typeof vi.fn>;
  findMany?: ReturnType<typeof vi.fn>;
}) {
  return {
    aiEvent: {
      create: overrides.create ?? vi.fn(),
      findMany: overrides.findMany ?? vi.fn(),
    },
  } as unknown as PrismaClient;
}

const baseRow = {
  id: "evt-1",
  runId: "run-1",
  eventType: "PLAN_CREATED",
  source: "orchestrator",
  payloadJson: { foo: "bar" },
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("EventRepository", () => {
  describe("create", () => {
    it("creates an event with the provided payload and maps it to the domain shape", async () => {
      const create = vi.fn().mockResolvedValue(baseRow);
      const repo = new EventRepository(makePrisma({ create }));

      const result = await repo.create({
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "orchestrator",
        payloadJson: { foo: "bar" },
      });

      expect(create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "PLAN_CREATED",
          source: "orchestrator",
          payloadJson: { foo: "bar" },
        },
      });
      expect(result).toEqual(baseRow);
    });

    it("defaults payloadJson to an empty object when omitted", async () => {
      const create = vi.fn().mockResolvedValue({ ...baseRow, payloadJson: {} });
      const repo = new EventRepository(makePrisma({ create }));

      await repo.create({ runId: "run-1", eventType: "BLOCKED", source: "agent" });

      expect(create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "BLOCKED",
          source: "agent",
          payloadJson: {},
        },
      });
    });
  });

  describe("findByRunId", () => {
    it("returns events for a run ordered ascending, mapped to the domain shape", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow, { ...baseRow, id: "evt-2" }]);
      const repo = new EventRepository(makePrisma({ findMany }));

      const results = await repo.findByRunId("run-1");

      expect(findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "asc" },
      });
      expect(results).toHaveLength(2);
      expect(results[0].id).toBe("evt-1");
      expect(results[1].id).toBe("evt-2");
    });

    it("returns an empty array when there are no events for the run", async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const repo = new EventRepository(makePrisma({ findMany }));

      const results = await repo.findByRunId("run-nonexistent");

      expect(results).toEqual([]);
    });
  });
});
