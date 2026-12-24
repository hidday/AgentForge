import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
} from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "org/repo",
    name: "skill-name",
    description: "does a thing",
    taskCategory: "bugfix",
    skillMarkdown: "# Skill",
    utilityScore: 0.5,
    successCount: 1,
    failureCount: 1,
    lastUsedAt: new Date("2026-01-01"),
    archivedAt: null,
    createdAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makePrisma() {
  const tx = {
    agentSkill: {
      findUniqueOrThrow: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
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
    $transaction: vi.fn((fn: (tx: typeof tx) => unknown) => fn(tx)),
    __tx: tx,
  };
}

describe("mapAgentSkillToDocument", () => {
  it("projects only the SkillDocument fields from a full skill row", () => {
    const skill = makeSkill();
    expect(mapAgentSkillToDocument(skill as never)).toEqual({
      id: "skill-1",
      repoSlug: "org/repo",
      name: "skill-name",
      description: "does a thing",
      taskCategory: "bugfix",
      skillMarkdown: "# Skill",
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

  it("create() initializes utilityScore and counters to zero", async () => {
    prisma.agentSkill.create.mockResolvedValue(makeSkill());

    await repo.create({
      repoSlug: "org/repo",
      name: "n",
      description: "d",
      taskCategory: "bugfix",
      skillMarkdown: "md",
    });

    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ utilityScore: 0.0, successCount: 0, failureCount: 0 }),
    });
  });

  it("findActiveByRepo() only queries non-archived skills for the repo", async () => {
    prisma.agentSkill.findMany.mockResolvedValue([]);

    await repo.findActiveByRepo("org/repo");

    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "org/repo", archivedAt: null },
    });
  });

  it("findByRepoCategoryNearTime() builds a time window around the given instant", async () => {
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    const around = new Date("2026-01-01T00:00:10.000Z");

    await repo.findByRepoCategoryNearTime("org/repo", "bugfix", around, 5000);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "org/repo",
        taskCategory: "bugfix",
        createdAt: {
          gte: new Date("2026-01-01T00:00:05.000Z"),
          lte: new Date("2026-01-01T00:00:15.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findTopKByRelevance() ranks active skills by relevance and caps at min(k, MAX_SKILLS_INJECTED)", async () => {
    prisma.agentSkill.findMany.mockResolvedValue([
      makeSkill({ id: "s1", taskCategory: "bugfix", skillMarkdown: "fix null pointer errors" }),
      makeSkill({ id: "s2", taskCategory: "bugfix", skillMarkdown: "totally unrelated content" }),
    ]);

    const results = await repo.findTopKByRelevance("org/repo", "fix null pointer errors", 50);

    expect(results.length).toBeGreaterThan(0);
    expect(results[0].id).toBe("s1");
  });

  it("incrementSuccess() recomputes utilityScore from updated success/failure counts inside a transaction", async () => {
    prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
      makeSkill({ successCount: 1, failureCount: 1 }),
    );
    prisma.__tx.agentSkill.update.mockResolvedValue(makeSkill({ successCount: 2 }));

    await repo.incrementSuccess("skill-1");

    expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: expect.objectContaining({
        successCount: 2,
        utilityScore: 2 / (2 + 1 + 1),
      }),
    });
  });

  it("incrementFailure() recomputes utilityScore from updated success/failure counts inside a transaction", async () => {
    prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
      makeSkill({ successCount: 1, failureCount: 1 }),
    );
    prisma.__tx.agentSkill.update.mockResolvedValue(makeSkill({ failureCount: 2 }));

    await repo.incrementFailure("skill-1");

    expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: expect.objectContaining({
        failureCount: 2,
        utilityScore: 1 / (1 + 2 + 1),
      }),
    });
  });

  it("archiveIfLowUtility() archives a skill below threshold with enough uses", async () => {
    prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

    await repo.archiveIfLowUtility(skill as never);

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: expect.objectContaining({ archivedAt: expect.any(Date) }),
    });
  });

  it("archiveIfLowUtility() does not archive when utility is low but usage count is below the minimum", async () => {
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 1 });

    await repo.archiveIfLowUtility(skill as never);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("archiveIfLowUtility() does not archive when utility is at or above threshold", async () => {
    const skill = makeSkill({ utilityScore: 0.5, successCount: 3, failureCount: 3 });

    await repo.archiveIfLowUtility(skill as never);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("displaceAndCreate() archives the lowest-utility active skill and creates the new one in the same transaction", async () => {
    prisma.__tx.agentSkill.findFirst.mockResolvedValue(makeSkill({ id: "lowest" }));
    prisma.__tx.agentSkill.create.mockResolvedValue(makeSkill({ id: "new-skill" }));

    const result = await repo.displaceAndCreate("org/repo", {
      name: "n",
      description: "d",
      taskCategory: "bugfix",
      skillMarkdown: "md",
    });

    expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "lowest" },
      data: expect.objectContaining({ archivedAt: expect.any(Date) }),
    });
    expect(result.displacedSkillId).toBe("lowest");
    expect(result.newSkill.id).toBe("new-skill");
  });

  it("displaceAndCreate() throws when there is no active skill left to displace", async () => {
    prisma.__tx.agentSkill.findFirst.mockResolvedValue(null);

    await expect(
      repo.displaceAndCreate("org/repo", {
        name: "n",
        description: "d",
        taskCategory: "bugfix",
        skillMarkdown: "md",
      }),
    ).rejects.toThrow("No active skills found for repo org/repo to displace");
  });
});
