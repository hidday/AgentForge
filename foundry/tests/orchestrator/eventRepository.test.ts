import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "PLAN_CREATED",
    source: "planner",
    payloadJson: { foo: "bar" },
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function makePrismaMock() {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
  } as unknown as PrismaClient;
}

describe("EventRepository", () => {
  describe("create", () => {
    it("creates an event with the given payload and maps it to the domain type", async () => {
      const prisma = makePrismaMock();
      const row = makeRow();
      (prisma.aiEvent.create as ReturnType<typeof vi.fn>).mockResolvedValue(row);
      const repo = new EventRepository(prisma);

      const result = await repo.create({
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "planner",
        payloadJson: { foo: "bar" },
      });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "PLAN_CREATED",
          source: "planner",
          payloadJson: { foo: "bar" },
        },
      });
      expect(result).toEqual({
        id: "event-1",
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "planner",
        payloadJson: { foo: "bar" },
        createdAt: row.createdAt,
      });
    });

    it("defaults payloadJson to an empty object when omitted", async () => {
      const prisma = makePrismaMock();
      (prisma.aiEvent.create as ReturnType<typeof vi.fn>).mockResolvedValue(
        makeRow({ payloadJson: {} }),
      );
      const repo = new EventRepository(prisma);

      await repo.create({ runId: "run-1", eventType: "BLOCKED", source: "orchestrator" });

      expect(prisma.aiEvent.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          eventType: "BLOCKED",
          source: "orchestrator",
          payloadJson: {},
        },
      });
    });
  });

  describe("findByRunId", () => {
    it("queries events for the run ordered ascending by creation time and maps them", async () => {
      const prisma = makePrismaMock();
      const rows = [makeRow({ id: "event-1" }), makeRow({ id: "event-2" })];
      (prisma.aiEvent.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(rows);
      const repo = new EventRepository(prisma);

      const result = await repo.findByRunId("run-1");

      expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "asc" },
      });
      expect(result).toHaveLength(2);
      expect(result.map((e) => e.id)).toEqual(["event-1", "event-2"]);
    });

    it("returns an empty array when the run has no events", async () => {
      const prisma = makePrismaMock();
      (prisma.aiEvent.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      const repo = new EventRepository(prisma);

      const result = await repo.findByRunId("run-without-events");

      expect(result).toEqual([]);
    });
  });
});
