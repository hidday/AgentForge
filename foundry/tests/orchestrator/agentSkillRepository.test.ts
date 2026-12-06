import { describe, it, expect, vi, beforeEach } from "vitest";
import { AgentSkillRepository, mapAgentSkillToDocument } from "../../src/orchestrator/agentSkillRepository.js";
import { scoreSkillRelevance } from "../../src/utils/similarity.js";

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "acme/widgets",
    name: "deploy-service",
    description: "How to deploy the service",
    taskCategory: "deployment",
    skillMarkdown: "# Deploying\nRun the deploy script against production.",
    successCount: 0,
    failureCount: 0,
    utilityScore: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastUsedAt: new Date("2026-01-01T00:00:00.000Z"),
    archivedAt: null,
    ...overrides,
  };
}

function makePrisma() {
  return {
    agentSkill: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(),
  };
}

describe("AgentSkillRepository", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: AgentSkillRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new AgentSkillRepository(prisma as never);
  });

  describe("mapAgentSkillToDocument", () => {
    it("projects an AgentSkill row down to its SkillDocument fields", () => {
      const skill = makeSkill({ successCount: 3, failureCount: 1 });

      const doc = mapAgentSkillToDocument(skill as never);

      expect(doc).toEqual({
        id: "skill-1",
        repoSlug: "acme/widgets",
        name: "deploy-service",
        description: "How to deploy the service",
        taskCategory: "deployment",
        skillMarkdown: skill.skillMarkdown,
        utilityScore: 0,
        lastUsedAt: skill.lastUsedAt,
      });
      expect(doc).not.toHaveProperty("successCount");
      expect(doc).not.toHaveProperty("archivedAt");
    });
  });

  describe("create", () => {
    it("creates with fresh counters and returns the raw row unmapped", async () => {
      const created = makeSkill();
      prisma.agentSkill.create.mockResolvedValue(created);

      const result = await repo.create({
        repoSlug: "acme/widgets",
        name: "deploy-service",
        description: "How to deploy the service",
        taskCategory: "deployment",
        skillMarkdown: "# Deploying",
      });

      expect(prisma.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "acme/widgets",
          name: "deploy-service",
          description: "How to deploy the service",
          taskCategory: "deployment",
          skillMarkdown: "# Deploying",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toBe(created);
    });
  });

  describe("findById", () => {
    it("returns the row when found", async () => {
      const skill = makeSkill({ id: "skill-42" });
      prisma.agentSkill.findUnique.mockResolvedValue(skill);

      const result = await repo.findById("skill-42");

      expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-42" } });
      expect(result).toBe(skill);
    });

    it("returns null when not found", async () => {
      prisma.agentSkill.findUnique.mockResolvedValue(null);

      const result = await repo.findById("missing");

      expect(result).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries within the default 5s window around the given time", async () => {
      const around = new Date("2026-06-01T12:00:00.000Z");
      prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());

      await repo.findByRepoCategoryNearTime("acme/widgets", "deployment", around);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "acme/widgets",
          taskCategory: "deployment",
          createdAt: {
            gte: new Date("2026-06-01T11:59:55.000Z"),
            lte: new Date("2026-06-01T12:00:05.000Z"),
          },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("honors a custom windowMs", async () => {
      const around = new Date("2026-06-01T12:00:00.000Z");
      prisma.agentSkill.findFirst.mockResolvedValue(null);

      const result = await repo.findByRepoCategoryNearTime("acme/widgets", "deployment", around, 1000);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "acme/widgets",
          taskCategory: "deployment",
          createdAt: {
            gte: new Date("2026-06-01T11:59:59.000Z"),
            lte: new Date("2026-06-01T12:00:01.000Z"),
          },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(result).toBeNull();
    });
  });

  describe("findActiveByRepo", () => {
    it("filters to the given repo with archivedAt null", async () => {
      const rows = [makeSkill({ id: "a" }), makeSkill({ id: "b" })];
      prisma.agentSkill.findMany.mockResolvedValue(rows);

      const result = await repo.findActiveByRepo("acme/widgets");

      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
      });
      expect(result).toBe(rows);
    });

    it("returns an empty array when nothing is active", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([]);

      const result = await repo.findActiveByRepo("acme/widgets");

      expect(result).toEqual([]);
    });
  });

  describe("countActiveByRepo", () => {
    it("counts active skills for the repo", async () => {
      prisma.agentSkill.count.mockResolvedValue(4);

      const result = await repo.countActiveByRepo("acme/widgets");

      expect(prisma.agentSkill.count).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
      });
      expect(result).toBe(4);
    });
  });

  describe("findLowestUtilityActive", () => {
    it("orders by utilityScore asc then lastUsedAt asc", async () => {
      const skill = makeSkill({ id: "lowest" });
      prisma.agentSkill.findFirst.mockResolvedValue(skill);

      const result = await repo.findLowestUtilityActive("acme/widgets");

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(result).toBe(skill);
    });

    it("returns null when there is no active skill", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(null);

      const result = await repo.findLowestUtilityActive("acme/widgets");

      expect(result).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt to a Date on the given skill", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill());

      await repo.archiveById("skill-1");

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("returns an empty array and still queries active skills when none exist", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([]);

      const result = await repo.findTopKByRelevance("acme/widgets", "deploy to production", 3);

      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
      });
      expect(result).toEqual([]);
    });

    it("ranks active skills by relevance score, highest first, and maps to SkillDocuments", async () => {
      const query = "deploy the service to production";
      const skillA = makeSkill({
        id: "a",
        taskCategory: "deployment",
        skillMarkdown: "Steps to deploy the service to production safely.",
        name: "deploy-service",
        description: "deploy the service",
      });
      const skillB = makeSkill({
        id: "b",
        taskCategory: "unrelated-topic",
        skillMarkdown: "Totally different content about zzz qqq xxx.",
        name: "other-thing",
        description: "nothing to do with deployment",
      });
      prisma.agentSkill.findMany.mockResolvedValue([skillB, skillA]);

      const result = await repo.findTopKByRelevance("acme/widgets", query, 3);

      const scoreA = scoreSkillRelevance(skillA, query);
      const scoreB = scoreSkillRelevance(skillB, query);
      expect(scoreA).toBeGreaterThan(scoreB);

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe("a");
      expect(result[1].id).toBe("b");
      expect(result[0]).toEqual(
        expect.objectContaining({
          id: "a",
          repoSlug: "acme/widgets",
          taskCategory: "deployment",
        }),
      );
    });

    it("clamps k to the configured MAX_SKILLS_INJECTED (default 3) even when a larger k is requested", async () => {
      const skills = Array.from({ length: 5 }, (_, i) =>
        makeSkill({ id: `skill-${i}`, skillMarkdown: `content ${i} `.repeat(5) }),
      );
      prisma.agentSkill.findMany.mockResolvedValue(skills);

      const result = await repo.findTopKByRelevance("acme/widgets", "content query", 10);

      expect(result.length).toBeLessThanOrEqual(3);
    });

    it("returns fewer than k documents when fewer than k active skills exist", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([makeSkill({ id: "only-one" })]);

      const result = await repo.findTopKByRelevance("acme/widgets", "anything", 3);

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("only-one");
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount, recomputes utilityScore, and bumps lastUsedAt inside a transaction", async () => {
      const skill = makeSkill({ id: "skill-1", successCount: 2, failureCount: 1 });
      const txUpdate = vi.fn().mockResolvedValue(makeSkill({ id: "skill-1", successCount: 3 }));
      const tx = {
        agentSkill: {
          findUniqueOrThrow: vi.fn().mockResolvedValue(skill),
          update: txUpdate,
        },
      };
      prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));

      await repo.incrementSuccess("skill-1");

      expect(tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      // newSuccessCount = 3; newUtilityScore = 3 / (3 + 1 + 1) = 0.6
      expect(txUpdate).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          successCount: 3,
          utilityScore: 0.6,
          lastUsedAt: expect.any(Date),
        },
      });
    });

    it("propagates rejection when the skill does not exist", async () => {
      const notFound = new Error("No AgentSkill found");
      const tx = {
        agentSkill: {
          findUniqueOrThrow: vi.fn().mockRejectedValue(notFound),
          update: vi.fn(),
        },
      };
      prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));

      await expect(repo.incrementSuccess("missing")).rejects.toThrow("No AgentSkill found");
      expect(tx.agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount, recomputes utilityScore, and bumps lastUsedAt inside a transaction", async () => {
      const skill = makeSkill({ id: "skill-1", successCount: 2, failureCount: 1 });
      const txUpdate = vi.fn().mockResolvedValue(makeSkill({ id: "skill-1", failureCount: 2 }));
      const tx = {
        agentSkill: {
          findUniqueOrThrow: vi.fn().mockResolvedValue(skill),
          update: txUpdate,
        },
      };
      prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));

      await repo.incrementFailure("skill-1");

      // newFailureCount = 2; newUtilityScore = 2 / (2 + 2 + 1) = 0.4
      expect(txUpdate).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          failureCount: 2,
          utilityScore: 0.4,
          lastUsedAt: expect.any(Date),
        },
      });
    });

    it("propagates rejection when the skill does not exist", async () => {
      const notFound = new Error("No AgentSkill found");
      const tx = {
        agentSkill: {
          findUniqueOrThrow: vi.fn().mockRejectedValue(notFound),
          update: vi.fn(),
        },
      };
      prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));

      await expect(repo.incrementFailure("missing")).rejects.toThrow("No AgentSkill found");
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives when utilityScore is below 0.2 and total uses is at least 5", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill());
      const skill = makeSkill({ id: "skill-1", utilityScore: 0.19, successCount: 2, failureCount: 3 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utilityScore is exactly at the 0.2 boundary", async () => {
      const skill = makeSkill({ id: "skill-1", utilityScore: 0.2, successCount: 3, failureCount: 2 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does not archive when total uses is below 5, even with a low utility score", async () => {
      const skill = makeSkill({ id: "skill-1", utilityScore: 0.1, successCount: 1, failureCount: 3 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("archives at exactly 5 total uses", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill());
      const skill = makeSkill({ id: "skill-1", utilityScore: 0.05, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility active skill and creates the new one inside a transaction", async () => {
      const lowestUtility = makeSkill({ id: "to-displace", utilityScore: 0.01 });
      const newRow = makeSkill({ id: "new-skill", name: "new-name" });
      const tx = {
        agentSkill: {
          findFirst: vi.fn().mockResolvedValue(lowestUtility),
          update: vi.fn().mockResolvedValue({ ...lowestUtility, archivedAt: new Date() }),
          create: vi.fn().mockResolvedValue(newRow),
        },
      };
      prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));

      const result = await repo.displaceAndCreate("acme/widgets", {
        name: "new-name",
        description: "new description",
        taskCategory: "deployment",
        skillMarkdown: "# New skill",
      });

      expect(tx.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widgets", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "to-displace" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(tx.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "acme/widgets",
          name: "new-name",
          description: "new description",
          taskCategory: "deployment",
          skillMarkdown: "# New skill",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual({ newSkill: newRow, displacedSkillId: "to-displace" });
    });

    it("throws when there is no active skill to displace, without creating anything", async () => {
      const tx = {
        agentSkill: {
          findFirst: vi.fn().mockResolvedValue(null),
          update: vi.fn(),
          create: vi.fn(),
        },
      };
      prisma.$transaction.mockImplementation(async (cb: (tx: unknown) => unknown) => cb(tx));

      await expect(
        repo.displaceAndCreate("acme/widgets", {
          name: "new-name",
          description: "new description",
          taskCategory: "deployment",
          skillMarkdown: "# New skill",
        }),
      ).rejects.toThrow("No active skills found for repo acme/widgets to displace");

      expect(tx.agentSkill.update).not.toHaveBeenCalled();
      expect(tx.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
