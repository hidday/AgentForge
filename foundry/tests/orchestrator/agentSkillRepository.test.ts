import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { env } from "../../src/config/env.js";

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "skill-1",
    repoSlug: "acme/widgets",
    name: "Deploy pipeline",
    description: "How to deploy",
    taskCategory: "deployment",
    skillMarkdown: "# Deploy\nRun the deploy script.",
    utilityScore: 0.5,
    successCount: 1,
    failureCount: 1,
    lastUsedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    archivedAt: null,
    ...overrides,
  } as AgentSkill;
}

function makePrismaMock() {
  const tx = {
    agentSkill: {
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      create: vi.fn(),
    },
  };
  const agentSkill = {
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
  };
  const $transaction = vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx));
  return {
    prisma: { agentSkill, $transaction } as unknown as PrismaClient,
    agentSkill,
    tx,
    $transaction,
  };
}

describe("mapAgentSkillToDocument", () => {
  it("maps a skill row to its SkillDocument projection", () => {
    const skill = makeSkill();
    const doc = mapAgentSkillToDocument(skill);

    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "acme/widgets",
      name: "Deploy pipeline",
      description: "How to deploy",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy\nRun the deploy script.",
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository", () => {
  describe("create", () => {
    it("creates a skill with zeroed counters and utility score", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.create.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);

      await repo.create({
        repoSlug: "acme/widgets",
        name: "Deploy pipeline",
        description: "How to deploy",
        taskCategory: "deployment",
        skillMarkdown: "# Deploy",
      });

      expect(agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "acme/widgets",
          name: "Deploy pipeline",
          description: "How to deploy",
          taskCategory: "deployment",
          skillMarkdown: "# Deploy",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
    });
  });

  describe("findById", () => {
    it("returns the skill when found", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findUnique.mockResolvedValue(makeSkill({ id: "skill-7" }));
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findById("skill-7");

      expect(agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-7" } });
      expect(result?.id).toBe("skill-7");
    });

    it("returns null when not found", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findUnique.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findById("missing");

      expect(result).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries with a time window centered on `around`", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findFirst.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);
      const around = new Date("2026-01-01T00:00:10.000Z");

      await repo.findByRepoCategoryNearTime("acme/widgets", "deployment", around, 2000);

      expect(agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "acme/widgets",
          taskCategory: "deployment",
          createdAt: {
            gte: new Date("2026-01-01T00:00:08.000Z"),
            lte: new Date("2026-01-01T00:00:12.000Z"),
          },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("defaults the window to 5000ms when not provided", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);
      const around = new Date("2026-01-01T00:00:10.000Z");

      await repo.findByRepoCategoryNearTime("acme/widgets", "deployment", around);

      expect(agentSkill.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: {
              gte: new Date("2026-01-01T00:00:05.000Z"),
              lte: new Date("2026-01-01T00:00:15.000Z"),
            },
          }),
        }),
      );
    });

    it("returns null when nothing is found", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findByRepoCategoryNearTime(
        "acme/widgets",
        "deployment",
        new Date(),
      );

      expect(result).toBeNull();
    });
  });

  describe("findActiveByRepo", () => {
    it("filters by repoSlug and archivedAt: null", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findMany.mockResolvedValue([makeSkill()]);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findActiveByRepo("acme/widgets");

      expect(agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
      });
      expect(result).toHaveLength(1);
    });
  });

  describe("countActiveByRepo", () => {
    it("counts active skills for a repo", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.count.mockResolvedValue(3);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.countActiveByRepo("acme/widgets");

      expect(agentSkill.count).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
      });
      expect(result).toBe(3);
    });
  });

  describe("findLowestUtilityActive", () => {
    it("orders by utilityScore asc, then lastUsedAt asc", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findFirst.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);

      await repo.findLowestUtilityActive("acme/widgets");

      expect(agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
    });

    it("returns null when there are no active skills", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findLowestUtilityActive("acme/widgets");

      expect(result).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt to a Date", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
      const repo = new AgentSkillRepository(prisma);

      await repo.archiveById("skill-1");

      expect(agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("ranks active skills by relevance and returns the top k as SkillDocuments", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      const relevant = makeSkill({
        id: "relevant",
        taskCategory: "database migration",
        skillMarkdown: "database migration steps for postgres",
      });
      const irrelevant = makeSkill({
        id: "irrelevant",
        taskCategory: "unrelated topic",
        skillMarkdown: "nothing to do with the query at all",
      });
      agentSkill.findMany.mockResolvedValue([irrelevant, relevant]);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findTopKByRelevance("acme/widgets", "database migration", 1);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("relevant");
    });

    it("caps k at env.MAX_SKILLS_INJECTED even when a larger k is requested", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      const skills = Array.from({ length: 10 }, (_, i) =>
        makeSkill({ id: `skill-${i}`, taskCategory: `category ${i}` }),
      );
      agentSkill.findMany.mockResolvedValue(skills);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findTopKByRelevance("acme/widgets", "category", 1000);

      expect(result).toHaveLength(env.MAX_SKILLS_INJECTED);
    });

    it("returns an empty array when there are no active skills", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.findMany.mockResolvedValue([]);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.findTopKByRelevance("acme/widgets", "anything", 5);

      expect(result).toEqual([]);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount and recomputes utilityScore inside a transaction", async () => {
      const { prisma, tx } = makePrismaMock();
      tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
        makeSkill({ successCount: 2, failureCount: 1 }),
      );
      tx.agentSkill.update.mockResolvedValue(makeSkill({ successCount: 3, failureCount: 1 }));
      const repo = new AgentSkillRepository(prisma);

      await repo.incrementSuccess("skill-1");

      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          successCount: 3,
          utilityScore: 3 / (3 + 1 + 1),
          lastUsedAt: expect.any(Date),
        },
      });
    });

    it("propagates the error when the skill does not exist", async () => {
      const { prisma, tx } = makePrismaMock();
      const notFound = new Error("No AgentSkill found");
      tx.agentSkill.findUniqueOrThrow.mockRejectedValue(notFound);
      const repo = new AgentSkillRepository(prisma);

      await expect(repo.incrementSuccess("missing")).rejects.toThrow("No AgentSkill found");
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount and recomputes utilityScore inside a transaction", async () => {
      const { prisma, tx } = makePrismaMock();
      tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
        makeSkill({ successCount: 2, failureCount: 1 }),
      );
      tx.agentSkill.update.mockResolvedValue(makeSkill({ successCount: 2, failureCount: 2 }));
      const repo = new AgentSkillRepository(prisma);

      await repo.incrementFailure("skill-1");

      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          failureCount: 2,
          utilityScore: 2 / (2 + 2 + 1),
          lastUsedAt: expect.any(Date),
        },
      });
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives the skill when utility is below 0.2 and total uses >= 5", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      agentSkill.update.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma);
      const skill = makeSkill({ id: "low-util", utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill);

      expect(agentSkill.update).toHaveBeenCalledWith({
        where: { id: "low-util" },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utility is below 0.2 but total uses < 5", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      const repo = new AgentSkillRepository(prisma);
      const skill = makeSkill({ id: "few-uses", utilityScore: 0.1, successCount: 1, failureCount: 2 });

      await repo.archiveIfLowUtility(skill);

      expect(agentSkill.update).not.toHaveBeenCalled();
    });

    it("does not archive when utility is at or above 0.2 regardless of use count", async () => {
      const { prisma, agentSkill } = makePrismaMock();
      const repo = new AgentSkillRepository(prisma);
      const skill = makeSkill({ id: "healthy", utilityScore: 0.2, successCount: 3, failureCount: 3 });

      await repo.archiveIfLowUtility(skill);

      expect(agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility active skill and creates the new one in the same transaction", async () => {
      const { prisma, tx } = makePrismaMock();
      const lowest = makeSkill({ id: "lowest", utilityScore: 0.0 });
      const created = makeSkill({ id: "new-skill" });
      tx.agentSkill.findFirst.mockResolvedValue(lowest);
      tx.agentSkill.update.mockResolvedValue({ ...lowest, archivedAt: new Date() });
      tx.agentSkill.create.mockResolvedValue(created);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.displaceAndCreate("acme/widgets", {
        name: "New skill",
        description: "desc",
        taskCategory: "cat",
        skillMarkdown: "md",
      });

      expect(tx.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "lowest" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(tx.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "acme/widgets",
          name: "New skill",
          description: "desc",
          taskCategory: "cat",
          skillMarkdown: "md",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual({ newSkill: created, displacedSkillId: "lowest" });
    });

    it("throws without creating or archiving when there are no active skills to displace", async () => {
      const { prisma, tx } = makePrismaMock();
      tx.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      await expect(
        repo.displaceAndCreate("acme/widgets", {
          name: "New skill",
          description: "desc",
          taskCategory: "cat",
          skillMarkdown: "md",
        }),
      ).rejects.toThrow("No active skills found for repo acme/widgets to displace");

      expect(tx.agentSkill.update).not.toHaveBeenCalled();
      expect(tx.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
