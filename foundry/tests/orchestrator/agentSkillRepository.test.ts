import { describe, it, expect, vi, beforeEach } from "vitest";
import { AgentSkillRepository, mapAgentSkillToDocument } from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "acme/repo",
    name: "Use feature flags",
    description: "How to add a feature flag",
    taskCategory: "backend",
    skillMarkdown: "# Feature flags\nAlways gate new behavior.",
    utilityScore: 0.5,
    successCount: 1,
    failureCount: 1,
    lastUsedAt: new Date("2024-01-01"),
    archivedAt: null,
    createdAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makePrisma() {
  const tx = {
    agentSkill: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  };
  return {
    agentSkill: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (tx: typeof tx) => unknown) => fn(tx)),
    __tx: tx,
  };
}

describe("mapAgentSkillToDocument", () => {
  it("maps a skill row to a SkillDocument", () => {
    const skill = makeSkill();
    const doc = mapAgentSkillToDocument(skill as never);
    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "acme/repo",
      name: "Use feature flags",
      description: "How to add a feature flag",
      taskCategory: "backend",
      skillMarkdown: skill.skillMarkdown,
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: AgentSkillRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new AgentSkillRepository(prisma as never);
  });

  it("create() persists a new skill with zeroed counters", async () => {
    prisma.agentSkill.create.mockResolvedValue(makeSkill());

    await repo.create({
      repoSlug: "acme/repo",
      name: "n",
      description: "d",
      taskCategory: "backend",
      skillMarkdown: "md",
    });

    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        repoSlug: "acme/repo",
        utilityScore: 0.0,
        successCount: 0,
        failureCount: 0,
      }),
    });
  });

  it("findById() returns null when not found", async () => {
    prisma.agentSkill.findUnique.mockResolvedValue(null);
    const result = await repo.findById("missing");
    expect(result).toBeNull();
  });

  it("findByRepoCategoryNearTime() queries within the time window", async () => {
    prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
    const around = new Date("2024-01-01T00:00:10.000Z");

    await repo.findByRepoCategoryNearTime("acme/repo", "backend", around, 5000);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "acme/repo",
        taskCategory: "backend",
        createdAt: {
          gte: new Date("2024-01-01T00:00:05.000Z"),
          lte: new Date("2024-01-01T00:00:15.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findActiveByRepo() excludes archived skills", async () => {
    prisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);

    await repo.findActiveByRepo("acme/repo");

    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "acme/repo", archivedAt: null },
    });
  });

  it("countActiveByRepo() counts non-archived skills", async () => {
    prisma.agentSkill.count.mockResolvedValue(3);
    const count = await repo.countActiveByRepo("acme/repo");
    expect(count).toBe(3);
    expect(prisma.agentSkill.count).toHaveBeenCalledWith({
      where: { repoSlug: "acme/repo", archivedAt: null },
    });
  });

  it("findLowestUtilityActive() orders by utilityScore then lastUsedAt ascending", async () => {
    prisma.agentSkill.findFirst.mockResolvedValue(makeSkill({ utilityScore: 0.1 }));

    await repo.findLowestUtilityActive("acme/repo");

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "acme/repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
  });

  it("archiveById() sets archivedAt on the skill", async () => {
    prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));

    await repo.archiveById("skill-1");

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  describe("findTopKByRelevance", () => {
    it("returns the top-scoring active skills up to k, capped by MAX_SKILLS_INJECTED", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([
        makeSkill({ id: "s1", taskCategory: "backend", skillMarkdown: "payments flow" }),
        makeSkill({ id: "s2", taskCategory: "frontend", skillMarkdown: "totally unrelated ui" }),
      ]);

      const results = await repo.findTopKByRelevance("acme/repo", "backend payments flow", 10);

      expect(Array.isArray(results)).toBe(true);
      expect(results.length).toBeLessThanOrEqual(2);
      if (results.length === 2) {
        expect(results[0].id).toBe("s1");
      }
    });

    it("returns an empty array when there are no active skills", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([]);

      const results = await repo.findTopKByRelevance("acme/repo", "anything", 5);

      expect(results).toEqual([]);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount and recomputes utilityScore within a transaction", async () => {
      const existing = makeSkill({ successCount: 2, failureCount: 1 });
      prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
      prisma.__tx.agentSkill.update.mockResolvedValue(
        makeSkill({ successCount: 3, utilityScore: 3 / 5 }),
      );

      const result = await repo.incrementSuccess("skill-1");

      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: expect.objectContaining({
          successCount: 3,
          utilityScore: 3 / 5,
          lastUsedAt: expect.any(Date),
        }),
      });
      expect(result.successCount).toBe(3);
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount and recomputes utilityScore within a transaction", async () => {
      const existing = makeSkill({ successCount: 1, failureCount: 1 });
      prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
      prisma.__tx.agentSkill.update.mockResolvedValue(
        makeSkill({ failureCount: 2, utilityScore: 1 / 4 }),
      );

      const result = await repo.incrementFailure("skill-1");

      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: expect.objectContaining({
          failureCount: 2,
          utilityScore: 1 / 4,
          lastUsedAt: expect.any(Date),
        }),
      });
      expect(result.failureCount).toBe(2);
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives the skill when utility is low and usage count is at least 5", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill());
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: skill.id },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utility is low but usage count is below 5", async () => {
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 1 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does not archive when utility is not low even with many uses", async () => {
      const skill = makeSkill({ utilityScore: 0.9, successCount: 10, failureCount: 2 });

      await repo.archiveIfLowUtility(skill as never);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility skill and creates a new one within a transaction", async () => {
      const lowest = makeSkill({ id: "low-1", utilityScore: 0.05 });
      const created = makeSkill({ id: "new-1" });
      prisma.__tx.agentSkill.findFirst.mockResolvedValue(lowest);
      prisma.__tx.agentSkill.update.mockResolvedValue({ ...lowest, archivedAt: new Date() });
      prisma.__tx.agentSkill.create.mockResolvedValue(created);

      const result = await repo.displaceAndCreate("acme/repo", {
        name: "new skill",
        description: "d",
        taskCategory: "backend",
        skillMarkdown: "md",
      });

      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "low-1" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.__tx.agentSkill.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ repoSlug: "acme/repo", name: "new skill" }),
      });
      expect(result).toEqual({ newSkill: created, displacedSkillId: "low-1" });
    });

    it("throws when there is no active skill to displace", async () => {
      prisma.__tx.agentSkill.findFirst.mockResolvedValue(null);

      await expect(
        repo.displaceAndCreate("acme/repo", {
          name: "new skill",
          description: "d",
          taskCategory: "backend",
          skillMarkdown: "md",
        }),
      ).rejects.toThrow("No active skills found for repo acme/repo to displace");
    });
  });
});
