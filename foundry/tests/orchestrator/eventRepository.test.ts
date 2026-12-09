import { describe, it, expect, vi } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    aiEvent: {
      create: vi.fn(),
      findMany: vi.fn(),
      ...overrides,
    },
  } as unknown as PrismaClient;
}

describe("EventRepository", () => {
  it("create() defaults payloadJson to {} when omitted", async () => {
    const row = {
      id: "evt-1",
      runId: "run-1",
      eventType: "RUN_REQUESTED",
      source: "api",
      payloadJson: {},
      createdAt: new Date(),
    };
    const prisma = makePrisma({ create: vi.fn().mockResolvedValue(row) });
    const repo = new EventRepository(prisma);

    const result = await repo.create({ runId: "run-1", eventType: "RUN_REQUESTED", source: "api" });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: { runId: "run-1", eventType: "RUN_REQUESTED", source: "api", payloadJson: {} },
    });
    expect(result.payloadJson).toEqual({});
  });

  it("create() forwards an explicit payloadJson", async () => {
    const payload = { note: "custom" };
    const row = {
      id: "evt-2",
      runId: "run-1",
      eventType: "PLAN_CREATED",
      source: "system",
      payloadJson: payload,
      createdAt: new Date(),
    };
    const prisma = makePrisma({ create: vi.fn().mockResolvedValue(row) });
    const repo = new EventRepository(prisma);

    await repo.create({ runId: "run-1", eventType: "PLAN_CREATED", source: "system", payloadJson: payload });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: { runId: "run-1", eventType: "PLAN_CREATED", source: "system", payloadJson: payload },
    });
  });

  it("findByRunId() orders events ascending by createdAt and maps all rows", async () => {
    const rows = [
      { id: "e1", runId: "run-1", eventType: "A", source: "api", payloadJson: {}, createdAt: new Date(1) },
      { id: "e2", runId: "run-1", eventType: "B", source: "api", payloadJson: {}, createdAt: new Date(2) },
    ];
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue(rows) });
    const repo = new EventRepository(prisma);

    const result = await repo.findByRunId("run-1");

    expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(result.map((r) => r.id)).toEqual(["e1", "e2"]);
  });

  it("findByRunId() returns an empty array when the run has no events", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new EventRepository(prisma);

    expect(await repo.findByRunId("run-none")).toEqual([]);
  });
});
