import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function buildPrisma(overrides: { create?: ReturnType<typeof vi.fn>; findMany?: ReturnType<typeof vi.fn> }) {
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
  source: "system",
  payloadJson: { plan: "x" },
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("EventRepository", () => {
  it("creates an event, defaulting payloadJson to {} when omitted", async () => {
    const create = vi.fn().mockResolvedValue({ ...baseRow, payloadJson: {} });
    const repo = new EventRepository(buildPrisma({ create }));

    const result = await repo.create({ runId: "run-1", eventType: "PLAN_CREATED", source: "system" });

    expect(create).toHaveBeenCalledWith({
      data: { runId: "run-1", eventType: "PLAN_CREATED", source: "system", payloadJson: {} },
    });
    expect(result.payloadJson).toEqual({});
    expect(result.id).toBe("evt-1");
  });

  it("creates an event preserving a provided payloadJson", async () => {
    const create = vi.fn().mockResolvedValue(baseRow);
    const repo = new EventRepository(buildPrisma({ create }));

    const result = await repo.create({
      runId: "run-1",
      eventType: "PLAN_CREATED",
      source: "system",
      payloadJson: { plan: "x" },
    });

    expect(result.payloadJson).toEqual({ plan: "x" });
  });

  it("findByRunId orders by createdAt ascending and maps all rows to domain", async () => {
    const findMany = vi.fn().mockResolvedValue([baseRow, { ...baseRow, id: "evt-2" }]);
    const repo = new EventRepository(buildPrisma({ findMany }));

    const result = await repo.findByRunId("run-1");

    expect(findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(result).toHaveLength(2);
    expect(result.map((r) => r.id)).toEqual(["evt-1", "evt-2"]);
  });

  it("findByRunId returns an empty array when there are no events", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const repo = new EventRepository(buildPrisma({ findMany }));

    const result = await repo.findByRunId("run-missing");

    expect(result).toEqual([]);
  });
});
