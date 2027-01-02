import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";
import { EventRepository } from "../../src/orchestrator/eventRepository.js";
import { IdempotencyRepository } from "../../src/orchestrator/idempotencyRepository.js";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrismaMock(modelName: string) {
  return {
    [modelName]: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
    },
    $transaction: vi.fn(),
  };
}

describe("ArtifactRepository", () => {
  function makeRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "art-1",
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { foo: "bar" },
      rawText: "raw",
      createdAt: new Date("2025-01-01T00:00:00Z"),
      ...overrides,
    };
  }

  it("create() persists and maps an artifact", async () => {
    const prisma = makePrismaMock("aiArtifact");
    prisma.aiArtifact.create.mockResolvedValue(makeRow());
    const repo = new ArtifactRepository(prisma as unknown as PrismaClient);

    const artifact = await repo.create({
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { foo: "bar" },
      rawText: "raw",
    });

    expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
      data: { runId: "run-1", type: "Plan", version: 1, payloadJson: { foo: "bar" }, rawText: "raw" },
    });
    expect(artifact.id).toBe("art-1");
    expect(artifact.payloadJson).toEqual({ foo: "bar" });
  });

  it("findByRunId() returns artifacts for a run, newest first", async () => {
    const prisma = makePrismaMock("aiArtifact");
    prisma.aiArtifact.findMany.mockResolvedValue([makeRow()]);
    const repo = new ArtifactRepository(prisma as unknown as PrismaClient);

    const artifacts = await repo.findByRunId("run-1");

    expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(artifacts).toHaveLength(1);
  });

  it("findLatestByType() returns the highest-version matching artifact, or null", async () => {
    const prisma = makePrismaMock("aiArtifact");
    prisma.aiArtifact.findFirst.mockResolvedValue(null);
    const repo = new ArtifactRepository(prisma as unknown as PrismaClient);

    const artifact = await repo.findLatestByType("run-1", "Plan");

    expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Plan" },
      orderBy: { version: "desc" },
    });
    expect(artifact).toBeNull();
  });
});

describe("EventRepository", () => {
  function makeRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "evt-1",
      runId: "run-1",
      eventType: "RUN_REQUESTED",
      source: "api",
      payloadJson: {},
      createdAt: new Date("2025-01-01T00:00:00Z"),
      ...overrides,
    };
  }

  it("create() defaults payloadJson to {} when omitted", async () => {
    const prisma = makePrismaMock("aiEvent");
    prisma.aiEvent.create.mockResolvedValue(makeRow());
    const repo = new EventRepository(prisma as unknown as PrismaClient);

    await repo.create({ runId: "run-1", eventType: "RUN_REQUESTED", source: "api" });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: { runId: "run-1", eventType: "RUN_REQUESTED", source: "api", payloadJson: {} },
    });
  });

  it("create() passes through an explicit payloadJson", async () => {
    const prisma = makePrismaMock("aiEvent");
    prisma.aiEvent.create.mockResolvedValue(makeRow({ payloadJson: { reason: "x" } }));
    const repo = new EventRepository(prisma as unknown as PrismaClient);

    await repo.create({
      runId: "run-1",
      eventType: "RUN_REQUESTED",
      source: "api",
      payloadJson: { reason: "x" },
    });

    expect(prisma.aiEvent.create).toHaveBeenCalledWith({
      data: { runId: "run-1", eventType: "RUN_REQUESTED", source: "api", payloadJson: { reason: "x" } },
    });
  });

  it("findByRunId() returns events for a run, oldest first", async () => {
    const prisma = makePrismaMock("aiEvent");
    prisma.aiEvent.findMany.mockResolvedValue([makeRow()]);
    const repo = new EventRepository(prisma as unknown as PrismaClient);

    const events = await repo.findByRunId("run-1");

    expect(prisma.aiEvent.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "asc" },
    });
    expect(events).toHaveLength(1);
  });
});

describe("IdempotencyRepository", () => {
  it("tryMarkProcessed() returns true when the event is newly recorded", async () => {
    const prisma = { processedEvent: { create: vi.fn().mockResolvedValue({}) } };
    const repo = new IdempotencyRepository(prisma as unknown as PrismaClient);

    const result = await repo.tryMarkProcessed("github", "evt-123");

    expect(result).toBe(true);
    expect(prisma.processedEvent.create).toHaveBeenCalledWith({
      data: { source: "github", externalEventId: "evt-123" },
    });
  });

  it("tryMarkProcessed() returns false on a unique-constraint violation (duplicate)", async () => {
    const duplicateError = Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
    const prisma = { processedEvent: { create: vi.fn().mockRejectedValue(duplicateError) } };
    const repo = new IdempotencyRepository(prisma as unknown as PrismaClient);

    const result = await repo.tryMarkProcessed("github", "evt-123");

    expect(result).toBe(false);
  });

  it("tryMarkProcessed() rethrows any other error", async () => {
    const otherError = Object.assign(new Error("Connection lost"), { code: "P1001" });
    const prisma = { processedEvent: { create: vi.fn().mockRejectedValue(otherError) } };
    const repo = new IdempotencyRepository(prisma as unknown as PrismaClient);

    await expect(repo.tryMarkProcessed("github", "evt-123")).rejects.toThrow("Connection lost");
  });

  it("tryMarkProcessed() rethrows a non-Error rejection as-is", async () => {
    const prisma = { processedEvent: { create: vi.fn().mockRejectedValue("not an error") } };
    const repo = new IdempotencyRepository(prisma as unknown as PrismaClient);

    await expect(repo.tryMarkProcessed("github", "evt-123")).rejects.toBe("not an error");
  });
});

describe("mapAgentSkillToDocument", () => {
  it("maps an AgentSkill row to the SkillDocument shape", () => {
    const skill = {
      id: "skill-1",
      repoSlug: "acme/repo",
      name: "Use zod for validation",
      description: "desc",
      taskCategory: "validation",
      skillMarkdown: "# markdown",
      utilityScore: 0.5,
      lastUsedAt: new Date("2025-01-01T00:00:00Z"),
    } as unknown as AgentSkill;

    const doc = mapAgentSkillToDocument(skill);

    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "acme/repo",
      name: "Use zod for validation",
      description: "desc",
      taskCategory: "validation",
      skillMarkdown: "# markdown",
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository", () => {
  function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
    return {
      id: "skill-1",
      repoSlug: "acme/repo",
      name: "name",
      description: "desc",
      taskCategory: "cat",
      skillMarkdown: "md",
      utilityScore: 0.5,
      successCount: 2,
      failureCount: 1,
      lastUsedAt: new Date("2025-01-01T00:00:00Z"),
      createdAt: new Date("2025-01-01T00:00:00Z"),
      archivedAt: null,
      ...overrides,
    } as unknown as AgentSkill;
  }

  it("create() defaults utilityScore/successCount/failureCount to 0", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.create.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    await repo.create({
      repoSlug: "acme/repo",
      name: "n",
      description: "d",
      taskCategory: "cat",
      skillMarkdown: "md",
    });

    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ utilityScore: 0.0, successCount: 0, failureCount: 0 }),
    });
  });

  it("findById() delegates to findUnique", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.findUnique.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const skill = await repo.findById("skill-1");

    expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-1" } });
    expect(skill?.id).toBe("skill-1");
  });

  it("findByRepoCategoryNearTime() queries within the time window around the given timestamp", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);
    const around = new Date("2025-01-01T00:00:00Z");

    await repo.findByRepoCategoryNearTime("acme/repo", "cat", around, 1000);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "acme/repo",
        taskCategory: "cat",
        createdAt: { gte: new Date("2024-12-31T23:59:59Z"), lte: new Date("2025-01-01T00:00:01Z") },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findActiveByRepo() excludes archived skills", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const skills = await repo.findActiveByRepo("acme/repo");

    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "acme/repo", archivedAt: null },
    });
    expect(skills).toHaveLength(1);
  });

  it("countActiveByRepo() counts only non-archived skills for the repo", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.count.mockResolvedValue(3);
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const count = await repo.countActiveByRepo("acme/repo");

    expect(prisma.agentSkill.count).toHaveBeenCalledWith({
      where: { repoSlug: "acme/repo", archivedAt: null },
    });
    expect(count).toBe(3);
  });

  it("findLowestUtilityActive() orders by utility then recency ascending", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    await repo.findLowestUtilityActive("acme/repo");

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "acme/repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
  });

  it("archiveById() sets archivedAt to the current time", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    await repo.archiveById("skill-1");

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("findTopKByRelevance() ranks active skills by relevance and returns at most k, capped by MAX_SKILLS_INJECTED", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.findMany.mockResolvedValue([
      makeSkill({ id: "s1", taskCategory: "auth", skillMarkdown: "login flow", name: "auth skill" }),
      makeSkill({ id: "s2", taskCategory: "unrelated", skillMarkdown: "nothing relevant", name: "other" }),
    ]);
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const results = await repo.findTopKByRelevance("acme/repo", "auth login flow", 5);

    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(5);
    expect(results[0].id).toBe("s1");
  });

  it("incrementSuccess() recomputes utilityScore from successCount/failureCount inside a transaction", async () => {
    const prisma = makePrismaMock("agentSkill");
    const existing = makeSkill({ successCount: 2, failureCount: 1 });
    const updated = makeSkill({ successCount: 3, failureCount: 1 });
    prisma.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
    prisma.agentSkill.update.mockResolvedValue(updated);
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const result = await repo.incrementSuccess("skill-1");

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { successCount: 3, utilityScore: 3 / 5, lastUsedAt: expect.any(Date) },
    });
    expect(result.successCount).toBe(3);
  });

  it("incrementFailure() recomputes utilityScore from successCount/failureCount inside a transaction", async () => {
    const prisma = makePrismaMock("agentSkill");
    const existing = makeSkill({ successCount: 2, failureCount: 1 });
    const updated = makeSkill({ successCount: 2, failureCount: 2 });
    prisma.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
    prisma.agentSkill.update.mockResolvedValue(updated);
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const result = await repo.incrementFailure("skill-1");

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { failureCount: 2, utilityScore: 2 / 5, lastUsedAt: expect.any(Date) },
    });
    expect(result.failureCount).toBe(2);
  });

  it("archiveIfLowUtility() archives when utility is below threshold and usage count is sufficient", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.update.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);
    const skill = makeSkill({ id: "low-1", utilityScore: 0.1, successCount: 1, failureCount: 4 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "low-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("archiveIfLowUtility() does not archive when utility is above threshold", async () => {
    const prisma = makePrismaMock("agentSkill");
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);
    const skill = makeSkill({ utilityScore: 0.9, successCount: 9, failureCount: 1 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("archiveIfLowUtility() does not archive when total uses are below the minimum sample size", async () => {
    const prisma = makePrismaMock("agentSkill");
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 1 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("displaceAndCreate() archives the lowest-utility skill and creates the new one in a transaction", async () => {
    const prisma = makePrismaMock("agentSkill");
    const lowest = makeSkill({ id: "lowest-1" });
    const created = makeSkill({ id: "new-1", name: "brand new" });
    prisma.agentSkill.findFirst.mockResolvedValue(lowest);
    prisma.agentSkill.update.mockResolvedValue({ ...lowest, archivedAt: new Date() });
    prisma.agentSkill.create.mockResolvedValue(created);
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    const result = await repo.displaceAndCreate("acme/repo", {
      name: "brand new",
      description: "d",
      taskCategory: "cat",
      skillMarkdown: "md",
    });

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "lowest-1" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(result.displacedSkillId).toBe("lowest-1");
    expect(result.newSkill.id).toBe("new-1");
  });

  it("displaceAndCreate() throws when there is no active skill to displace", async () => {
    const prisma = makePrismaMock("agentSkill");
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) => cb(prisma));
    const repo = new AgentSkillRepository(prisma as unknown as PrismaClient);

    await expect(
      repo.displaceAndCreate("acme/repo", {
        name: "n",
        description: "d",
        taskCategory: "cat",
        skillMarkdown: "md",
      }),
    ).rejects.toThrow(/No active skills found for repo acme\/repo/);
  });
});
