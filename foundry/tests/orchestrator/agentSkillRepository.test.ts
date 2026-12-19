import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "auth-middleware",
    description: "Use when adding auth middleware.",
    taskCategory: "auth middleware",
    skillMarkdown: "Always use JWT tokens with RS256 for stateless auth.",
    successCount: 0,
    failureCount: 0,
    utilityScore: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastUsedAt: new Date("2026-01-01T00:00:00.000Z"),
    archivedAt: null,
    ...overrides,
  } as AgentSkill;
}

function makePrismaMock() {
  const tx = {
    agentSkill: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  };
  const prisma = {
    agentSkill: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: typeof tx) => unknown) => cb(tx)),
  };
  return { prisma: prisma as unknown as PrismaClient, tx, prismaRaw: prisma };
}

describe("mapAgentSkillToDocument", () => {
  it("maps an AgentSkill row to a SkillDocument", () => {
    const skill = makeSkill({ id: "skill-7", lastUsedAt: new Date("2026-02-01T00:00:00.000Z") });

    const doc = mapAgentSkillToDocument(skill);

    expect(doc).toEqual({
      id: "skill-7",
      repoSlug: "test-repo",
      name: "auth-middleware",
      description: "Use when adding auth middleware.",
      taskCategory: "auth middleware",
      skillMarkdown: "Always use JWT tokens with RS256 for stateless auth.",
      utilityScore: 0,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository", () => {
  describe("create", () => {
    it("creates a skill with zeroed counters and utility score", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.create.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);

      await repo.create({
        repoSlug: "test-repo",
        name: "auth-middleware",
        description: "desc",
        taskCategory: "auth middleware",
        skillMarkdown: "md",
      });

      expect(prismaRaw.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "test-repo",
          name: "auth-middleware",
          description: "desc",
          taskCategory: "auth middleware",
          skillMarkdown: "md",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
    });
  });

  describe("findById", () => {
    it("returns the skill when found", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const skill = makeSkill();
      prismaRaw.agentSkill.findUnique.mockResolvedValue(skill);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findById("skill-1");

      expect(prismaRaw.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      expect(result).toBe(skill);
    });

    it("returns null when not found", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.findUnique.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findById("missing");

      expect(result).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries with a time window derived from the default windowMs", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);
      const around = new Date("2026-06-08T16:26:58.000Z");

      await repo.findByRepoCategoryNearTime("test-repo", "auth middleware", around);

      expect(prismaRaw.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "test-repo",
          taskCategory: "auth middleware",
          createdAt: {
            gte: new Date("2026-06-08T16:26:53.000Z"),
            lte: new Date("2026-06-08T16:27:03.000Z"),
          },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("honors a custom windowMs", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);
      const around = new Date("2026-06-08T16:26:58.000Z");

      await repo.findByRepoCategoryNearTime("test-repo", "auth middleware", around, 1000);

      expect(prismaRaw.agentSkill.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          createdAt: {
            gte: new Date("2026-06-08T16:26:57.000Z"),
            lte: new Date("2026-06-08T16:26:59.000Z"),
          },
        }),
        orderBy: { createdAt: "desc" },
      });
    });
  });

  describe("findActiveByRepo", () => {
    it("queries non-archived skills for the repo", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const skills = [makeSkill()];
      prismaRaw.agentSkill.findMany.mockResolvedValue(skills);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findActiveByRepo("test-repo");

      expect(prismaRaw.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toBe(skills);
    });
  });

  describe("countActiveByRepo", () => {
    it("returns the active skill count for the repo", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.count.mockResolvedValue(5);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.countActiveByRepo("test-repo");

      expect(prismaRaw.agentSkill.count).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toBe(5);
    });

    it("returns 0 when there are no active skills", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.count.mockResolvedValue(0);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.countActiveByRepo("test-repo");

      expect(result).toBe(0);
    });
  });

  describe("findLowestUtilityActive", () => {
    it("returns the lowest-utility active skill when one exists", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const skill = makeSkill({ utilityScore: 0.1 });
      prismaRaw.agentSkill.findFirst.mockResolvedValue(skill);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findLowestUtilityActive("test-repo");

      expect(prismaRaw.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(result).toBe(skill);
    });

    it("returns null when there are no active skills", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findLowestUtilityActive("test-repo");

      expect(result).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt to the current time", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.update.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);

      await repo.archiveById("skill-1");

      expect(prismaRaw.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("ranks active skills by relevance to the query and returns the top k as documents", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const relevant = makeSkill({
        id: "skill-relevant",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT tokens with RS256 for stateless auth middleware.",
      });
      const irrelevant = makeSkill({
        id: "skill-irrelevant",
        name: "database-migrations",
        description: "Use when writing database migration scripts.",
        taskCategory: "database migrations",
        skillMarkdown: "Always write reversible database migration scripts.",
      });
      prismaRaw.agentSkill.findMany.mockResolvedValue([irrelevant, relevant]);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findTopKByRelevance("test-repo", "auth middleware", 1);

      expect(prismaRaw.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toHaveLength(1);
      expect(result[0]?.id).toBe("skill-relevant");
    });

    it("caps k at the configured MAX_SKILLS_INJECTED even when a larger k is requested", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const skills = Array.from({ length: 10 }, (_, i) =>
        makeSkill({ id: `skill-${i}`, taskCategory: `category ${i}` }),
      );
      prismaRaw.agentSkill.findMany.mockResolvedValue(skills);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findTopKByRelevance("test-repo", "category", 10);

      expect(result.length).toBeLessThanOrEqual(3);
    });

    it("returns an empty array when the repo has no active skills", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.findMany.mockResolvedValue([]);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findTopKByRelevance("test-repo", "anything", 3);

      expect(result).toEqual([]);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount and recomputes utilityScore inside a transaction", async () => {
      const { prisma, tx } = makePrismaMock();
      const skill = makeSkill({ id: "skill-1", successCount: 2, failureCount: 1 });
      tx.agentSkill.findUniqueOrThrow.mockResolvedValue(skill);
      tx.agentSkill.update.mockResolvedValue({ ...skill, successCount: 3 });
      const repo = new AgentSkillRepository(prisma);

      await repo.incrementSuccess("skill-1");

      expect(tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          successCount: 3,
          utilityScore: 3 / 5,
          lastUsedAt: expect.any(Date),
        },
      });
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount and recomputes utilityScore inside a transaction", async () => {
      const { prisma, tx } = makePrismaMock();
      const skill = makeSkill({ id: "skill-1", successCount: 2, failureCount: 1 });
      tx.agentSkill.findUniqueOrThrow.mockResolvedValue(skill);
      tx.agentSkill.update.mockResolvedValue({ ...skill, failureCount: 2 });
      const repo = new AgentSkillRepository(prisma);

      await repo.incrementFailure("skill-1");

      expect(tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          failureCount: 2,
          utilityScore: 2 / 5,
          lastUsedAt: expect.any(Date),
        },
      });
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives a skill with low utility and enough uses", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      prismaRaw.agentSkill.update.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);
      const skill = makeSkill({ id: "skill-1", utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill);

      expect(prismaRaw.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utilityScore is at or above the threshold", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const repo = new AgentSkillRepository(prisma);
      const skill = makeSkill({ utilityScore: 0.2, successCount: 3, failureCount: 2 });

      await repo.archiveIfLowUtility(skill);

      expect(prismaRaw.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does not archive when total uses are below the minimum threshold", async () => {
      const { prisma, prismaRaw } = makePrismaMock();
      const repo = new AgentSkillRepository(prisma);
      const skill = makeSkill({ utilityScore: 0.05, successCount: 1, failureCount: 2 });

      await repo.archiveIfLowUtility(skill);

      expect(prismaRaw.agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility skill and creates the new skill inside a transaction", async () => {
      const { prisma, tx } = makePrismaMock();
      const lowestUtility = makeSkill({ id: "skill-low", utilityScore: 0.05 });
      const newSkillRow = makeSkill({ id: "skill-new", utilityScore: 0 });
      tx.agentSkill.findFirst.mockResolvedValue(lowestUtility);
      tx.agentSkill.update.mockResolvedValue({ ...lowestUtility, archivedAt: new Date() });
      tx.agentSkill.create.mockResolvedValue(newSkillRow);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.displaceAndCreate("test-repo", {
        name: "new-skill",
        description: "desc",
        taskCategory: "category",
        skillMarkdown: "md",
      });

      expect(tx.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-low" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(tx.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "test-repo",
          name: "new-skill",
          description: "desc",
          taskCategory: "category",
          skillMarkdown: "md",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual({ newSkill: newSkillRow, displacedSkillId: "skill-low" });
    });

    it("throws when there are no active skills to displace", async () => {
      const { prisma, tx } = makePrismaMock();
      tx.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      await expect(
        repo.displaceAndCreate("test-repo", {
          name: "new-skill",
          description: "desc",
          taskCategory: "category",
          skillMarkdown: "md",
        }),
      ).rejects.toThrow("No active skills found for repo test-repo to displace");
      expect(tx.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
