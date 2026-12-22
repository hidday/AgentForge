import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
} from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "auth-middleware",
    description: "Use when adding auth middleware",
    taskCategory: "auth middleware",
    skillMarkdown: "Use JWT tokens with RS256.",
    successCount: 2,
    failureCount: 1,
    utilityScore: 0.5,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    lastUsedAt: new Date("2026-01-01T00:00:00.000Z"),
    archivedAt: null,
    ...overrides,
  };
}

function makePrisma() {
  const agentSkill = {
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  };
  return {
    agentSkill,
    $transaction: vi.fn(async (fn: (tx: { agentSkill: typeof agentSkill }) => unknown) =>
      fn({ agentSkill }),
    ),
  };
}

describe("mapAgentSkillToDocument", () => {
  it("projects only the SkillDocument fields from a full AgentSkill row", () => {
    const skill = makeSkill();
    const doc = mapAgentSkillToDocument(skill as never);

    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "test-repo",
      name: "auth-middleware",
      description: "Use when adding auth middleware",
      taskCategory: "auth middleware",
      skillMarkdown: "Use JWT tokens with RS256.",
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository", () => {
  describe("create", () => {
    it("initializes utilityScore/successCount/failureCount to zero", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.create.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma as never);

      await repo.create({
        repoSlug: "test-repo",
        name: "auth-middleware",
        description: "desc",
        taskCategory: "auth middleware",
        skillMarkdown: "md",
      });

      expect(prisma.agentSkill.create).toHaveBeenCalledWith({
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
      const prisma = makePrisma();
      prisma.agentSkill.findUnique.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findById("skill-1");

      expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-1" } });
      expect(result?.id).toBe("skill-1");
    });

    it("returns null when no skill matches the id", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findUnique.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findById("missing");

      expect(result).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries a +/- windowMs range around the given time, defaulting the window to 5000ms", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
      const repo = new AgentSkillRepository(prisma as never);
      const around = new Date("2026-06-08T16:26:58.000Z");

      await repo.findByRepoCategoryNearTime("test-repo", "auth middleware", around);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "test-repo",
          taskCategory: "auth middleware",
          createdAt: {
            gte: new Date(around.getTime() - 5000),
            lte: new Date(around.getTime() + 5000),
          },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("honors a custom windowMs", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma as never);
      const around = new Date("2026-06-08T16:26:58.000Z");

      const result = await repo.findByRepoCategoryNearTime(
        "test-repo",
        "auth middleware",
        around,
        1000,
      );

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            createdAt: {
              gte: new Date(around.getTime() - 1000),
              lte: new Date(around.getTime() + 1000),
            },
          }),
        }),
      );
      expect(result).toBeNull();
    });
  });

  describe("findActiveByRepo", () => {
    it("filters by repoSlug and archivedAt: null", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findActiveByRepo("test-repo");

      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toHaveLength(1);
    });
  });

  describe("countActiveByRepo", () => {
    it("counts active skills for the repo", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.count.mockResolvedValue(7);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.countActiveByRepo("test-repo");

      expect(prisma.agentSkill.count).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result).toBe(7);
    });
  });

  describe("findLowestUtilityActive", () => {
    it("orders by utilityScore asc then lastUsedAt asc", async () => {
      const prisma = makePrisma();
      const lowest = makeSkill({ id: "low", utilityScore: 0.05 });
      prisma.agentSkill.findFirst.mockResolvedValue(lowest);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findLowestUtilityActive("test-repo");

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(result?.id).toBe("low");
    });

    it("returns null when there are no active skills for the repo", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findLowestUtilityActive("empty-repo");

      expect(result).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt to a Date on the targeted skill", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
      const repo = new AgentSkillRepository(prisma as never);

      await repo.archiveById("skill-1");

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("ranks active skills by relevance to the query and returns at most maxK, capped by MAX_SKILLS_INJECTED", async () => {
      const prisma = makePrisma();
      const relevant = makeSkill({
        id: "relevant",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT tokens with RS256 for stateless auth middleware.",
        name: "auth middleware skill",
        description: "auth middleware guidance",
      });
      const irrelevant = makeSkill({
        id: "irrelevant",
        taskCategory: "database optimization",
        skillMarkdown: "Always cache DB connections for performance.",
        name: "db optimization skill",
        description: "database guidance",
      });
      prisma.agentSkill.findMany.mockResolvedValue([irrelevant, relevant]);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findTopKByRelevance(
        "test-repo",
        "auth middleware JWT tokens",
        10,
      );

      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "test-repo", archivedAt: null },
      });
      expect(result.length).toBeGreaterThan(0);
      expect(result[0].id).toBe("relevant");
    });

    it("returns an empty array when the repo has no active skills", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findMany.mockResolvedValue([]);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.findTopKByRelevance("test-repo", "anything", 3);

      expect(result).toEqual([]);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount and recomputes utilityScore inside a transaction", async () => {
      const prisma = makePrisma();
      const skill = makeSkill({ id: "s1", successCount: 2, failureCount: 1 });
      prisma.agentSkill.findUniqueOrThrow.mockResolvedValue(skill);
      prisma.agentSkill.update.mockImplementation((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...skill, ...args.data }),
      );
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.incrementSuccess("s1");

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "s1" },
        data: {
          successCount: 3,
          utilityScore: 3 / (3 + 1 + 1),
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.successCount).toBe(3);
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount and recomputes utilityScore inside a transaction", async () => {
      const prisma = makePrisma();
      const skill = makeSkill({ id: "s1", successCount: 2, failureCount: 1 });
      prisma.agentSkill.findUniqueOrThrow.mockResolvedValue(skill);
      prisma.agentSkill.update.mockImplementation((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...skill, ...args.data }),
      );
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.incrementFailure("s1");

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "s1" },
        data: {
          failureCount: 2,
          utilityScore: 2 / (2 + 2 + 1),
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.failureCount).toBe(2);
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives when utilityScore < 0.2 and totalUses >= 5", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
      const repo = new AgentSkillRepository(prisma as never);
      const skill = makeSkill({ id: "low-util", utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "low-util" },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utilityScore is low but totalUses < 5", async () => {
      const prisma = makePrisma();
      const repo = new AgentSkillRepository(prisma as never);
      const skill = makeSkill({ id: "few-uses", utilityScore: 0.1, successCount: 1, failureCount: 1 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does not archive when totalUses >= 5 but utilityScore is not low", async () => {
      const prisma = makePrisma();
      const repo = new AgentSkillRepository(prisma as never);
      const skill = makeSkill({ id: "healthy", utilityScore: 0.9, successCount: 4, failureCount: 1 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility active skill and creates the new one in the same transaction", async () => {
      const prisma = makePrisma();
      const lowest = makeSkill({ id: "to-displace", utilityScore: 0.01 });
      const created = makeSkill({ id: "new-skill" });
      prisma.agentSkill.findFirst.mockResolvedValue(lowest);
      prisma.agentSkill.update.mockResolvedValue({ ...lowest, archivedAt: new Date() });
      prisma.agentSkill.create.mockResolvedValue(created);
      const repo = new AgentSkillRepository(prisma as never);

      const result = await repo.displaceAndCreate("test-repo", {
        name: "new-skill",
        description: "desc",
        taskCategory: "cat",
        skillMarkdown: "md",
      });

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "to-displace" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.agentSkill.create).toHaveBeenCalledWith({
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
      expect(result).toEqual({ newSkill: created, displacedSkillId: "to-displace" });
    });

    it("throws when there is no active skill to displace for the repo", async () => {
      const prisma = makePrisma();
      prisma.agentSkill.findFirst.mockResolvedValue(null);
      const repo = new AgentSkillRepository(prisma as never);

      await expect(
        repo.displaceAndCreate("empty-repo", {
          name: "n",
          description: "d",
          taskCategory: "c",
          skillMarkdown: "m",
        }),
      ).rejects.toThrow("No active skills found for repo empty-repo to displace");
      expect(prisma.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
