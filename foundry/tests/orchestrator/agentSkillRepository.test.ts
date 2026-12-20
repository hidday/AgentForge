import { describe, it, expect, vi } from "vitest";
import { AgentSkillRepository, mapAgentSkillToDocument } from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function baseSkill(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "skill-1",
    repoSlug: "org/repo",
    name: "deploy-service",
    description: "deploys the service",
    taskCategory: "deployment",
    skillMarkdown: "# Deploy\nRun the deploy script.",
    utilityScore: 0,
    successCount: 0,
    failureCount: 0,
    lastUsedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

function buildPrisma(overrides: Record<string, unknown> = {}, txImpl?: (tx: unknown) => unknown) {
  const agentSkill = {
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    ...overrides,
  };
  return {
    agentSkill,
    $transaction: vi.fn(async (cb: (tx: { agentSkill: typeof agentSkill }) => unknown) =>
      cb({ agentSkill: txImpl ? (txImpl({ agentSkill }) as typeof agentSkill) : agentSkill }),
    ),
  } as unknown as PrismaClient;
}

describe("mapAgentSkillToDocument", () => {
  it("maps the Prisma model to the public SkillDocument shape", () => {
    const skill = baseSkill();
    const doc = mapAgentSkillToDocument(skill as never);
    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "org/repo",
      name: "deploy-service",
      description: "deploys the service",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy\nRun the deploy script.",
      utilityScore: 0,
      lastUsedAt: null,
    });
  });
});

describe("AgentSkillRepository", () => {
  it("create initializes utilityScore/successCount/failureCount to zero", async () => {
    const create = vi.fn().mockResolvedValue(baseSkill());
    const prisma = buildPrisma({ create });
    const repo = new AgentSkillRepository(prisma);

    await repo.create({
      repoSlug: "org/repo",
      name: "deploy-service",
      description: "deploys the service",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy",
    });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({ utilityScore: 0.0, successCount: 0, failureCount: 0 }),
    });
  });

  it("findById returns null when not found", async () => {
    const findUnique = vi.fn().mockResolvedValue(null);
    const repo = new AgentSkillRepository(buildPrisma({ findUnique }));
    expect(await repo.findById("missing")).toBeNull();
  });

  it("findByRepoCategoryNearTime queries a time window centered on `around`", async () => {
    const findFirst = vi.fn().mockResolvedValue(baseSkill());
    const repo = new AgentSkillRepository(buildPrisma({ findFirst }));
    const around = new Date("2026-01-01T00:00:10Z");

    await repo.findByRepoCategoryNearTime("org/repo", "deployment", around, 5000);

    expect(findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "org/repo",
        taskCategory: "deployment",
        createdAt: { gte: new Date("2026-01-01T00:00:05Z"), lte: new Date("2026-01-01T00:00:15Z") },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findByRepoCategoryNearTime defaults the window to 5000ms", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const repo = new AgentSkillRepository(buildPrisma({ findFirst }));
    const around = new Date("2026-01-01T00:00:10Z");

    await repo.findByRepoCategoryNearTime("org/repo", "deployment", around);

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: { gte: new Date("2026-01-01T00:00:05Z"), lte: new Date("2026-01-01T00:00:15Z") },
        }),
      }),
    );
  });

  it("findActiveByRepo only queries non-archived skills", async () => {
    const findMany = vi.fn().mockResolvedValue([baseSkill()]);
    const repo = new AgentSkillRepository(buildPrisma({ findMany }));

    await repo.findActiveByRepo("org/repo");

    expect(findMany).toHaveBeenCalledWith({ where: { repoSlug: "org/repo", archivedAt: null } });
  });

  it("countActiveByRepo returns the active skill count", async () => {
    const count = vi.fn().mockResolvedValue(3);
    const repo = new AgentSkillRepository(buildPrisma({ count }));

    expect(await repo.countActiveByRepo("org/repo")).toBe(3);
  });

  it("findLowestUtilityActive orders by utilityScore then lastUsedAt ascending", async () => {
    const findFirst = vi.fn().mockResolvedValue(baseSkill());
    const repo = new AgentSkillRepository(buildPrisma({ findFirst }));

    await repo.findLowestUtilityActive("org/repo");

    expect(findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "org/repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
  });

  it("archiveById sets archivedAt to the current time", async () => {
    const update = vi.fn().mockResolvedValue(baseSkill());
    const repo = new AgentSkillRepository(buildPrisma({ update }));

    await repo.archiveById("skill-1");

    expect(update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("findTopKByRelevance ranks active skills by relevance and caps at MAX_SKILLS_INJECTED", async () => {
    const skills = [
      baseSkill({ id: "s-low", taskCategory: "unrelated", skillMarkdown: "nothing matches here" }),
      baseSkill({ id: "s-high", taskCategory: "database migration", skillMarkdown: "run database migration now" }),
      baseSkill({ id: "s-mid", taskCategory: "database", skillMarkdown: "database work" }),
    ];
    const findMany = vi.fn().mockResolvedValue(skills);
    const repo = new AgentSkillRepository(buildPrisma({ findMany }));

    const result = await repo.findTopKByRelevance("org/repo", "database migration", 10);

    // env.MAX_SKILLS_INJECTED defaults to 3, so k=10 is still capped by that env default.
    expect(result.length).toBeLessThanOrEqual(3);
    expect(result[0].id).toBe("s-high");
  });

  it("findTopKByRelevance caps results at the requested k when smaller than MAX_SKILLS_INJECTED", async () => {
    const skills = [
      baseSkill({ id: "s1", taskCategory: "database migration" }),
      baseSkill({ id: "s2", taskCategory: "database migration" }),
    ];
    const findMany = vi.fn().mockResolvedValue(skills);
    const repo = new AgentSkillRepository(buildPrisma({ findMany }));

    const result = await repo.findTopKByRelevance("org/repo", "database migration", 1);

    expect(result).toHaveLength(1);
  });

  it("incrementSuccess recomputes utilityScore as newSuccessCount / (newSuccessCount + failureCount + 1)", async () => {
    const existing = baseSkill({ successCount: 2, failureCount: 1 });
    const findUniqueOrThrow = vi.fn().mockResolvedValue(existing);
    const update = vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...existing, ...data }));
    const repo = new AgentSkillRepository(buildPrisma({ findUniqueOrThrow, update }));

    const result = await repo.incrementSuccess("skill-1");

    // successCount 2 -> 3; utilityScore = 3 / (3 + 1 + 1) = 0.6
    expect(update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { successCount: 3, utilityScore: 0.6, lastUsedAt: expect.any(Date) },
    });
    expect(result.successCount).toBe(3);
  });

  it("incrementFailure recomputes utilityScore as successCount / (successCount + newFailureCount + 1)", async () => {
    const existing = baseSkill({ successCount: 2, failureCount: 1 });
    const findUniqueOrThrow = vi.fn().mockResolvedValue(existing);
    const update = vi.fn().mockImplementation(({ data }) => Promise.resolve({ ...existing, ...data }));
    const repo = new AgentSkillRepository(buildPrisma({ findUniqueOrThrow, update }));

    const result = await repo.incrementFailure("skill-1");

    // failureCount 1 -> 2; utilityScore = 2 / (2 + 2 + 1) = 0.4
    expect(update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { failureCount: 2, utilityScore: 0.4, lastUsedAt: expect.any(Date) },
    });
    expect(result.failureCount).toBe(2);
  });

  describe("archiveIfLowUtility", () => {
    it("archives a skill with low utility and enough uses", async () => {
      const update = vi.fn().mockResolvedValue(baseSkill());
      const repo = new AgentSkillRepository(buildPrisma({ update }));
      const skill = baseSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill as never);

      expect(update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utility is low but usage count is below the threshold", async () => {
      const update = vi.fn();
      const repo = new AgentSkillRepository(buildPrisma({ update }));
      const skill = baseSkill({ utilityScore: 0.1, successCount: 1, failureCount: 2 });

      await repo.archiveIfLowUtility(skill as never);

      expect(update).not.toHaveBeenCalled();
    });

    it("does not archive when utility score is at or above the threshold", async () => {
      const update = vi.fn();
      const repo = new AgentSkillRepository(buildPrisma({ update }));
      const skill = baseSkill({ utilityScore: 0.2, successCount: 3, failureCount: 3 });

      await repo.archiveIfLowUtility(skill as never);

      expect(update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility active skill and creates the new one in a transaction", async () => {
      const lowestUtility = baseSkill({ id: "skill-low" });
      const newSkillRow = baseSkill({ id: "skill-new", name: "new-skill" });
      const findFirst = vi.fn().mockResolvedValue(lowestUtility);
      const update = vi.fn().mockResolvedValue({ ...lowestUtility, archivedAt: new Date() });
      const create = vi.fn().mockResolvedValue(newSkillRow);
      const repo = new AgentSkillRepository(buildPrisma({ findFirst, update, create }));

      const result = await repo.displaceAndCreate("org/repo", {
        name: "new-skill",
        description: "new",
        taskCategory: "deployment",
        skillMarkdown: "# New",
      });

      expect(update).toHaveBeenCalledWith({
        where: { id: "skill-low" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(create).toHaveBeenCalledWith({
        data: expect.objectContaining({ name: "new-skill", utilityScore: 0.0 }),
      });
      expect(result.newSkill.id).toBe("skill-new");
      expect(result.displacedSkillId).toBe("skill-low");
    });

    it("throws when there is no active skill to displace", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const repo = new AgentSkillRepository(buildPrisma({ findFirst }));

      await expect(
        repo.displaceAndCreate("org/repo", {
          name: "new-skill",
          description: "new",
          taskCategory: "deployment",
          skillMarkdown: "# New",
        }),
      ).rejects.toThrow("No active skills found for repo org/repo to displace");
    });
  });
});
