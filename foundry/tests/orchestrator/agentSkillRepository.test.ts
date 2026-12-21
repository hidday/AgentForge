import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
} from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeSkill(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "skill-1",
    repoSlug: "acme/widget",
    name: "fix-lint",
    description: "Fixes lint errors",
    taskCategory: "lint",
    skillMarkdown: "# Fix lint errors\nRun eslint --fix and resolve remaining issues.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 2,
    lastUsedAt: new Date("2026-01-01T00:00:00Z"),
    archivedAt: null,
    createdAt: new Date("2025-12-01T00:00:00Z"),
    ...overrides,
  };
}

function makePrisma(overrides: Record<string, ReturnType<typeof vi.fn>> = {}) {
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
      ...overrides,
    },
    $transaction: vi.fn(async (cb: (tx: typeof prisma.agentSkill extends never ? never : any) => unknown) =>
      cb(tx),
    ),
    __tx: tx,
  };
  return prisma as unknown as PrismaClient & { __tx: typeof tx };
}

describe("mapAgentSkillToDocument", () => {
  it("maps an AgentSkill row to a SkillDocument", () => {
    const skill = makeSkill();
    const doc = mapAgentSkillToDocument(skill as never);

    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "acme/widget",
      name: "fix-lint",
      description: "Fixes lint errors",
      taskCategory: "lint",
      skillMarkdown: skill.skillMarkdown,
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository", () => {
  describe("create", () => {
    it("creates a skill with zeroed counters and utility score", async () => {
      const skill = makeSkill();
      const create = vi.fn().mockResolvedValue(skill);
      const prisma = makePrisma({ create });
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.create({
        repoSlug: "acme/widget",
        name: "fix-lint",
        description: "Fixes lint errors",
        taskCategory: "lint",
        skillMarkdown: skill.skillMarkdown,
      });

      expect(create).toHaveBeenCalledWith({
        data: {
          repoSlug: "acme/widget",
          name: "fix-lint",
          description: "Fixes lint errors",
          taskCategory: "lint",
          skillMarkdown: skill.skillMarkdown,
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual(skill);
    });
  });

  describe("findById", () => {
    it("returns the skill when found", async () => {
      const skill = makeSkill();
      const findUnique = vi.fn().mockResolvedValue(skill);
      const repo = new AgentSkillRepository(makePrisma({ findUnique }));

      expect(await repo.findById("skill-1")).toEqual(skill);
      expect(findUnique).toHaveBeenCalledWith({ where: { id: "skill-1" } });
    });

    it("returns null when not found", async () => {
      const findUnique = vi.fn().mockResolvedValue(null);
      const repo = new AgentSkillRepository(makePrisma({ findUnique }));

      expect(await repo.findById("missing")).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries within the default 5s time window", async () => {
      const skill = makeSkill();
      const findFirst = vi.fn().mockResolvedValue(skill);
      const repo = new AgentSkillRepository(makePrisma({ findFirst }));
      const around = new Date("2026-01-01T00:00:10Z");

      await repo.findByRepoCategoryNearTime("acme/widget", "lint", around);

      expect(findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "acme/widget",
          taskCategory: "lint",
          createdAt: {
            gte: new Date(around.getTime() - 5000),
            lte: new Date(around.getTime() + 5000),
          },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("honors a custom window size", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const repo = new AgentSkillRepository(makePrisma({ findFirst }));
      const around = new Date("2026-01-01T00:00:10Z");

      await repo.findByRepoCategoryNearTime("acme/widget", "lint", around, 1000);

      expect(findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: {
              gte: new Date(around.getTime() - 1000),
              lte: new Date(around.getTime() + 1000),
            },
          }),
        }),
      );
    });
  });

  describe("findActiveByRepo", () => {
    it("filters by repoSlug and excludes archived skills", async () => {
      const findMany = vi.fn().mockResolvedValue([makeSkill()]);
      const repo = new AgentSkillRepository(makePrisma({ findMany }));

      await repo.findActiveByRepo("acme/widget");

      expect(findMany).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widget", archivedAt: null },
      });
    });
  });

  describe("countActiveByRepo", () => {
    it("counts active skills for a repo", async () => {
      const count = vi.fn().mockResolvedValue(3);
      const repo = new AgentSkillRepository(makePrisma({ count }));

      expect(await repo.countActiveByRepo("acme/widget")).toBe(3);
      expect(count).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widget", archivedAt: null },
      });
    });
  });

  describe("findLowestUtilityActive", () => {
    it("orders by utilityScore then lastUsedAt ascending", async () => {
      const skill = makeSkill({ utilityScore: 0.1 });
      const findFirst = vi.fn().mockResolvedValue(skill);
      const repo = new AgentSkillRepository(makePrisma({ findFirst }));

      const result = await repo.findLowestUtilityActive("acme/widget");

      expect(findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "acme/widget", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(result).toEqual(skill);
    });

    it("returns null when there are no active skills", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const repo = new AgentSkillRepository(makePrisma({ findFirst }));

      expect(await repo.findLowestUtilityActive("acme/widget")).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt to a Date", async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const repo = new AgentSkillRepository(makePrisma({ update }));

      await repo.archiveById("skill-1");

      expect(update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("ranks active skills by relevance and caps at min(k, MAX_SKILLS_INJECTED)", async () => {
      const skills = [
        makeSkill({
          id: "s-lint",
          taskCategory: "lint",
          skillMarkdown: "fix eslint errors across the repository quickly",
          name: "fix-lint",
          description: "lint fixer",
        }),
        makeSkill({
          id: "s-deploy",
          taskCategory: "deploy",
          skillMarkdown: "deploy the service to production safely",
          name: "deploy-service",
          description: "deployment helper",
        }),
        makeSkill({
          id: "s-test",
          taskCategory: "test",
          skillMarkdown: "write and run unit tests for coverage",
          name: "write-tests",
          description: "test writer",
        }),
      ];
      const findMany = vi.fn().mockResolvedValue(skills);
      const repo = new AgentSkillRepository(makePrisma({ findMany }));

      const results = await repo.findTopKByRelevance("acme/widget", "lint", 10);

      // MAX_SKILLS_INJECTED default is 3, so even though k=10 was requested, we cap there.
      expect(results.length).toBeLessThanOrEqual(3);
      expect(results[0].id).toBe("s-lint");
    });

    it("returns an empty array when there are no active skills", async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const repo = new AgentSkillRepository(makePrisma({ findMany }));

      const results = await repo.findTopKByRelevance("acme/widget", "anything", 5);

      expect(results).toEqual([]);
    });

    it("respects a k smaller than MAX_SKILLS_INJECTED", async () => {
      const skills = [makeSkill({ id: "s1" }), makeSkill({ id: "s2" }), makeSkill({ id: "s3" })];
      const findMany = vi.fn().mockResolvedValue(skills);
      const repo = new AgentSkillRepository(makePrisma({ findMany }));

      const results = await repo.findTopKByRelevance("acme/widget", "lint", 1);

      expect(results).toHaveLength(1);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount and recomputes utilityScore within a transaction", async () => {
      const prisma = makePrisma();
      prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
        makeSkill({ successCount: 2, failureCount: 1 }),
      );
      prisma.__tx.agentSkill.update.mockImplementation(({ data }: { data: object }) =>
        Promise.resolve({ ...makeSkill(), ...data }),
      );
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.incrementSuccess("skill-1");

      expect(prisma.__tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: "skill-1" },
      });
      // newSuccessCount = 3, newUtilityScore = 3 / (3 + 1 + 1) = 0.6
      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          successCount: 3,
          utilityScore: 0.6,
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.successCount).toBe(3);
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount and recomputes utilityScore within a transaction", async () => {
      const prisma = makePrisma();
      prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
        makeSkill({ successCount: 2, failureCount: 1 }),
      );
      prisma.__tx.agentSkill.update.mockImplementation(({ data }: { data: object }) =>
        Promise.resolve({ ...makeSkill(), ...data }),
      );
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.incrementFailure("skill-1");

      // newFailureCount = 2, newUtilityScore = 2 / (2 + 2 + 1) = 0.4
      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          failureCount: 2,
          utilityScore: 0.4,
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.failureCount).toBe(2);
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives a skill with low utility and at least 5 total uses", async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const repo = new AgentSkillRepository(makePrisma({ update }));
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill as never);

      expect(update).toHaveBeenCalledWith({
        where: { id: skill.id },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utility is low but total uses are under 5", async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const repo = new AgentSkillRepository(makePrisma({ update }));
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 2 });

      await repo.archiveIfLowUtility(skill as never);

      expect(update).not.toHaveBeenCalled();
    });

    it("does not archive when utility score is at or above the threshold", async () => {
      const update = vi.fn().mockResolvedValue(undefined);
      const repo = new AgentSkillRepository(makePrisma({ update }));
      const skill = makeSkill({ utilityScore: 0.2, successCount: 3, failureCount: 3 });

      await repo.archiveIfLowUtility(skill as never);

      expect(update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility active skill and creates a new one within a transaction", async () => {
      const prisma = makePrisma();
      const lowest = makeSkill({ id: "skill-low", utilityScore: 0.05 });
      const created = makeSkill({ id: "skill-new" });
      prisma.__tx.agentSkill.findFirst.mockResolvedValue(lowest);
      prisma.__tx.agentSkill.update.mockResolvedValue(undefined);
      prisma.__tx.agentSkill.create.mockResolvedValue(created);
      const repo = new AgentSkillRepository(prisma);

      const result = await repo.displaceAndCreate("acme/widget", {
        name: "new-skill",
        description: "new",
        taskCategory: "lint",
        skillMarkdown: "# new",
      });

      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-low" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.__tx.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "acme/widget",
          name: "new-skill",
          description: "new",
          taskCategory: "lint",
          skillMarkdown: "# new",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual({ newSkill: created, displacedSkillId: "skill-low" });
    });

    it("throws when there are no active skills to displace", async () => {
      const prisma = makePrisma();
      prisma.__tx.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma);

      await expect(
        repo.displaceAndCreate("acme/widget", {
          name: "new-skill",
          description: "new",
          taskCategory: "lint",
          skillMarkdown: "# new",
        }),
      ).rejects.toThrow("No active skills found for repo acme/widget to displace");

      expect(prisma.__tx.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
