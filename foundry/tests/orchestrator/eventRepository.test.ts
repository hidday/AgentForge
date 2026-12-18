import { describe, it, expect, vi, beforeEach } from "vitest";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "event-1",
    runId: "run-1",
    eventType: "PLAN_CREATED",
    source: "orchestrator",
    payloadJson: {},
    createdAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("EventRepository", () => {
  let aiEvent: { create: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
  let repo: EventRepository;

  beforeEach(() => {
    aiEvent = { create: vi.fn(), findMany: vi.fn() };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    repo = new EventRepository({ aiEvent } as any);
  });

  it("create() defaults payloadJson to {} when omitted", async () => {
    aiEvent.create.mockResolvedValue(makeRow());
    const result = await repo.create({ runId: "run-1", eventType: "PLAN_CREATED", source: "orchestrator" });
    expect(aiEvent.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        eventType: "PLAN_CREATED",
        source: "orchestrator",
        payloadJson: {},
      },
    });
    expect(result.id).toBe("event-1");
  });

  it("create() forwards an explicit payload", async () => {
    aiEvent.create.mockResolvedValue(makeRow({ payloadJson: { detail: "x" } }));
    await repo.create({
      runId: "run-1",
      eventType: "PLAN_CREATED",
      source: "orchestrator",
      payloadJson: { detail: "x" },
    });
    expect(aiEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ payloadJson: { detail: "x" } }),
    });
  });

  it("findByRunId() orders oldest-first and maps every row", async () => {
    aiEvent.findMany.mockResolvedValue([makeRow({ id: "e1" }), makeRow({ id: "e2" })]);
    const result = await repo.findByRunId("run-1");
    expect(aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(result.map((r) => r.id)).toEqual(["e1", "e2"]);
  });

  it("findByRunId() returns an empty array when the run has no events", async () => {
    aiEvent.findMany.mockResolvedValue([]);
    expect(await repo.findByRunId("run-missing")).toEqual([]);
  });
});
