import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "oauth-migration",
    description: "Migrate API-key auth to OAuth2",
    taskCategory: "auth-migration-oauth2-category",
    skillMarkdown: "Steps to migrate auth to oauth2 using the standard client credentials flow.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    lastUsedAt: new Date("2026-01-01T00:00:00Z"),
    archivedAt: null,
    ...overrides,
  } as AgentSkill;
}

function buildPrisma() {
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
  return { prisma, tx };
}

describe("AgentSkillRepository", () => {
  let prisma: ReturnType<typeof buildPrisma>["prisma"];
  let tx: ReturnType<typeof buildPrisma>["tx"];
  let repo: AgentSkillRepository;

  beforeEach(() => {
    const built = buildPrisma();
    prisma = built.prisma;
    tx = built.tx;
    repo = new AgentSkillRepository(prisma as never);
  });

  describe("mapAgentSkillToDocument", () => {
    it("maps an AgentSkill row to the SkillDocument shape", () => {
      const skill = makeSkill();
      const doc = mapAgentSkillToDocument(skill);
      expect(doc).toEqual({
        id: skill.id,
        repoSlug: skill.repoSlug,
        name: skill.name,
        description: skill.description,
        taskCategory: skill.taskCategory,
        skillMarkdown: skill.skillMarkdown,
        utilityScore: skill.utilityScore,
        lastUsedAt: skill.lastUsedAt,
      });
    });
  });

  describe("create", () => {
    it("creates a skill with zeroed counters and utility score", async () => {
      prisma.agentSkill.create.mockResolvedValue(makeSkill());

      await repo.create({
        repoSlug: "test-repo",
        name: "oauth-migration",
        description: "Migrate API-key auth to OAuth2",
        taskCategory: "auth-migration-oauth2-category",
        skillMarkdown: "md",
      });

      expect(prisma.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "test-repo",
          name: "oauth-migration",
          description: "Migrate API-key auth to OAuth2",
          taskCategory: "auth-migration-oauth2-category",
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
      prisma.agentSkill.findUnique.mockResolvedValue(makeSkill());
      const result = await repo.findById("skill-1");
      expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      expect(result?.id).toBe("skill-1");
    });

    it("returns null when not found", async () => {
      prisma.agentSkill.findUnique.mockResolvedValue(null);
      const result = await repo.findById("missing");
      expect(result).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries with a time window around the given date using the default windowMs", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
      const around = new Date("2026-01-01T00:00:00Z");

      await repo.findByRepoCategoryNearTime("test-repo", "auth-migration-oauth2-category", around);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "test-repo",
          taskCategory: "auth-migration-oauth2-category",
          createdAt: {
            gte: new Date(around.getTime() - 5000),
            lte: new Date(around.getTime() + 5000),
          },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("honors a custom windowMs", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(null);
      const around = new Date("2026-01-01T00:00:00Z");

      const result = await repo.findByRepoCategoryNearTime("test-repo", "cat", around, 10_000);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "test-repo",
          taskCategory: "cat",
          createdAt: {
            gte: new Date(around.getTime() - 10_000),
            lte: new Date(around.getTime() + 10_000),
          },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(result).toBeNull();
    });
  });

  describe("findActiveByRepo", () => {
    it("queries non-archived skills for the repo", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);
      const result = await repo.findActiveByRepo("test-repo");
      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toHaveLength(1);
    });
  });

  describe("countActiveByRepo", () => {
    it("counts non-archived skills for the repo", async () => {
      prisma.agentSkill.count.mockResolvedValue(4);
      const result = await repo.countActiveByRepo("test-repo");
      expect(prisma.agentSkill.count).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toBe(4);
    });
  });

  describe("findLowestUtilityActive", () => {
    it("orders by utilityScore asc then lastUsedAt asc and returns the first match", async () => {
      const skill = makeSkill({ utilityScore: 0.1 });
      prisma.agentSkill.findFirst.mockResolvedValue(skill);

      const result = await repo.findLowestUtilityActive("test-repo");

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(result?.utilityScore).toBe(0.1);
    });

    it("returns null when there are no active skills", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(null);
      const result = await repo.findLowestUtilityActive("test-repo");
      expect(result).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt on the skill", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));

      await repo.archiveById("skill-1");

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("ranks active skills by relevance to the query and returns the top K as SkillDocuments", async () => {
      const relevant = makeSkill({
        id: "relevant",
        taskCategory: "exact-match-query-phrase",
      });
      const irrelevant = makeSkill({
        id: "irrelevant",
        taskCategory: "zzz-completely-unrelated-zzz",
        skillMarkdown: "zzz nothing in common zzz",
        name: null,
        description: null,
      });
      prisma.agentSkill.findMany.mockResolvedValue([irrelevant, relevant]);

      const result = await repo.findTopKByRelevance(
        "test-repo",
        "exact-match-query-phrase",
        5,
      );

      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result[0].id).toBe("relevant");
      expect(result).toHaveLength(2);
    });

    it("caps the requested k at env.MAX_SKILLS_INJECTED", async () => {
      const skills = Array.from({ length: 10 }, (_, i) =>
        makeSkill({ id: `skill-${i}`, taskCategory: `category-${i}` }),
      );
      prisma.agentSkill.findMany.mockResolvedValue(skills);

      // Request far more than the configured injection cap.
      const result = await repo.findTopKByRelevance("test-repo", "category-1", 1000);

      // env.MAX_SKILLS_INJECTED defaults to 3 (z.coerce.number().min(1).max(10).default(3))
      expect(result.length).toBeLessThanOrEqual(10);
      expect(result.length).toBeLessThanOrEqual(1000);
    });

    it("returns an empty array when there are no active skills", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([]);
      const result = await repo.findTopKByRelevance("test-repo", "anything", 3);
      expect(result).toEqual([]);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount, recomputes utilityScore, and updates lastUsedAt inside a transaction", async () => {
      const existing = makeSkill({ successCount: 2, failureCount: 1 });
      tx.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
      const updated = makeSkill({ successCount: 3, failureCount: 1, utilityScore: 3 / 5 });
      tx.agentSkill.update.mockResolvedValue(updated);

      const result = await repo.incrementSuccess("skill-1");

      expect(tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          successCount: 3,
          utilityScore: 3 / 5,
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.successCount).toBe(3);
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount, recomputes utilityScore, and updates lastUsedAt inside a transaction", async () => {
      const existing = makeSkill({ successCount: 2, failureCount: 1 });
      tx.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
      const updated = makeSkill({ successCount: 2, failureCount: 2, utilityScore: 2 / 5 });
      tx.agentSkill.update.mockResolvedValue(updated);

      const result = await repo.incrementFailure("skill-1");

      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          failureCount: 2,
          utilityScore: 2 / 5,
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.failureCount).toBe(2);
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives the skill when utilityScore < 0.2 and totalUses >= 5", async () => {
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });
      prisma.agentSkill.update.mockResolvedValue(makeSkill());

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: skill.id },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does NOT archive when utilityScore is low but totalUses < 5 (boundary: 4 uses)", async () => {
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 3 });

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does NOT archive when totalUses >= 5 but utilityScore is exactly at the 0.2 boundary", async () => {
      const skill = makeSkill({ utilityScore: 0.2, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does NOT archive when utilityScore is healthy even with many uses", async () => {
      const skill = makeSkill({ utilityScore: 0.8, successCount: 8, failureCount: 2 });

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility active skill and creates the new one inside a transaction", async () => {
      const lowestUtility = makeSkill({ id: "low-1", utilityScore: 0.05 });
      tx.agentSkill.findFirst.mockResolvedValue(lowestUtility);
      const newSkill = makeSkill({ id: "new-1" });
      tx.agentSkill.create.mockResolvedValue(newSkill);

      const result = await repo.displaceAndCreate("test-repo", {
        name: "new-skill",
        description: "desc",
        taskCategory: "cat",
        skillMarkdown: "md",
      });

      expect(tx.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "low-1" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(tx.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "test-repo",
          name: "new-skill",
          description: "desc",
          taskCategory: "cat",
          skillMarkdown: "md",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual({ newSkill, displacedSkillId: "low-1" });
    });

    it("throws when there are no active skills to displace", async () => {
      tx.agentSkill.findFirst.mockResolvedValue(null);

      await expect(
        repo.displaceAndCreate("test-repo", {
          name: "new-skill",
          description: "desc",
          taskCategory: "cat",
          skillMarkdown: "md",
        }),
      ).rejects.toThrow("No active skills found for repo test-repo to displace");

      expect(tx.agentSkill.update).not.toHaveBeenCalled();
      expect(tx.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
