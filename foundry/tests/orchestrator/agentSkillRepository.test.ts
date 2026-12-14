import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "skill-1",
    repoSlug: "org/repo",
    name: "retry-flaky-tests",
    description: "Retries flaky network tests",
    taskCategory: "testing",
    skillMarkdown: "# retry flaky tests",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    archivedAt: null,
    lastUsedAt: new Date("2024-01-01T00:00:00Z"),
    createdAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  } as AgentSkill;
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
    $transaction: vi.fn((cb: (tx: unknown) => unknown) => cb(tx)),
    __tx: tx,
  } as unknown as PrismaClient & { __tx: typeof tx };
}

describe("mapAgentSkillToDocument", () => {
  it("projects only the SkillDocument fields from a full AgentSkill row", () => {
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

describe("AgentSkillRepository", () => {
  it("create() seeds utilityScore/successCount/failureCount at zero", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma);

    await repo.create({
      repoSlug: "org/repo",
      name: "n",
      description: "d",
      taskCategory: "c",
      skillMarkdown: "m",
    });

    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ utilityScore: 0.0, successCount: 0, failureCount: 0 }),
    });
  });

  it("findById() returns null for a missing id", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.findUnique as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.findById("nope")).toBeNull();
    expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "nope" } });
  });

  it("findByRepoCategoryNearTime() builds a time window around the given timestamp using the window size", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma);
    const around = new Date("2024-06-01T12:00:00.000Z");

    await repo.findByRepoCategoryNearTime("org/repo", "testing", around, 1000);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "org/repo",
        taskCategory: "testing",
        createdAt: {
          gte: new Date("2024-06-01T11:59:59.000Z"),
          lte: new Date("2024-06-01T12:00:01.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findActiveByRepo() filters out archived skills", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new AgentSkillRepository(prisma);

    await repo.findActiveByRepo("org/repo");

    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "org/repo", archivedAt: null },
    });
  });

  it("countActiveByRepo() returns the count from prisma", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.count as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(4);
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.countActiveByRepo("org/repo")).toBe(4);
  });

  it("findLowestUtilityActive() orders by utilityScore then lastUsedAt ascending", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma);

    await repo.findLowestUtilityActive("org/repo");

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "org/repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
  });

  it("archiveById() stamps archivedAt with a Date", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.update as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma);

    await repo.archiveById("skill-1");

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("findTopKByRelevance() ranks active skills by relevance and truncates to k", async () => {
    const prisma = makePrisma();
    const skills = [
      makeSkill({ id: "a", name: "unrelated topic", description: "x", skillMarkdown: "nothing", taskCategory: "misc" }),
      makeSkill({ id: "b", name: "retry flaky network tests", description: "retry flaky network tests", skillMarkdown: "retry flaky network tests", taskCategory: "testing" }),
    ];
    (prisma.agentSkill.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(skills);
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.findTopKByRelevance("org/repo", "retry flaky network tests", 1);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("b");
  });

  it("findTopKByRelevance() caps k at env.MAX_SKILLS_INJECTED even when a larger k is requested", async () => {
    const prisma = makePrisma();
    const skills = [
      makeSkill({ id: "a" }),
      makeSkill({ id: "b" }),
      makeSkill({ id: "c" }),
      makeSkill({ id: "d" }),
    ];
    (prisma.agentSkill.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(skills);
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.findTopKByRelevance("org/repo", "query", 10);

    expect(result.length).toBeLessThanOrEqual(3);
  });

  it("findTopKByRelevance() returns an empty array when there are no active skills", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.findTopKByRelevance("org/repo", "query", 3)).toEqual([]);
  });

  it("incrementSuccess() increments successCount and recomputes utilityScore inside a transaction", async () => {
    const prisma = makePrisma();
    prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
      makeSkill({ successCount: 2, failureCount: 1 }),
    );
    prisma.__tx.agentSkill.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      makeSkill({ ...data }),
    );
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.incrementSuccess("skill-1");

    expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: expect.objectContaining({
        successCount: 3,
        utilityScore: 3 / (3 + 1 + 1),
        lastUsedAt: expect.any(Date),
      }),
    });
    expect(result.successCount).toBe(3);
  });

  it("incrementFailure() increments failureCount and recomputes utilityScore inside a transaction", async () => {
    const prisma = makePrisma();
    prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(
      makeSkill({ successCount: 2, failureCount: 1 }),
    );
    prisma.__tx.agentSkill.update.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
      makeSkill({ ...data }),
    );
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.incrementFailure("skill-1");

    expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: expect.objectContaining({
        failureCount: 2,
        utilityScore: 2 / (2 + 2 + 1),
      }),
    });
    expect(result.failureCount).toBe(2);
  });

  it("archiveIfLowUtility() archives when utility is below 0.2 and total uses reach 5", async () => {
    const prisma = makePrisma();
    (prisma.agentSkill.update as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma);
    const skill = makeSkill({ id: "skill-2", utilityScore: 0.1, successCount: 1, failureCount: 4 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-2" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("archiveIfLowUtility() does not archive when utility is low but total uses are under 5", async () => {
    const prisma = makePrisma();
    const repo = new AgentSkillRepository(prisma);
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 1 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("archiveIfLowUtility() does not archive when utility is at or above 0.2 regardless of use count", async () => {
    const prisma = makePrisma();
    const repo = new AgentSkillRepository(prisma);
    const skill = makeSkill({ utilityScore: 0.2, successCount: 5, failureCount: 5 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("displaceAndCreate() archives the lowest-utility active skill and creates the new one in the same transaction", async () => {
    const prisma = makePrisma();
    prisma.__tx.agentSkill.findFirst.mockResolvedValue(makeSkill({ id: "low-util" }));
    prisma.__tx.agentSkill.create.mockResolvedValue(makeSkill({ id: "new-skill" }));
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.displaceAndCreate("org/repo", {
      name: "n",
      description: "d",
      taskCategory: "c",
      skillMarkdown: "m",
    });

    expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "low-util" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(prisma.__tx.agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ repoSlug: "org/repo", utilityScore: 0.0 }),
    });
    expect(result).toEqual({ newSkill: expect.objectContaining({ id: "new-skill" }), displacedSkillId: "low-util" });
  });

  it("displaceAndCreate() throws when there is no active skill to displace", async () => {
    const prisma = makePrisma();
    prisma.__tx.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma);

    await expect(
      repo.displaceAndCreate("org/repo", {
        name: "n",
        description: "d",
        taskCategory: "c",
        skillMarkdown: "m",
      }),
    ).rejects.toThrow(/No active skills found for repo org\/repo/);
    expect(prisma.__tx.agentSkill.create).not.toHaveBeenCalled();
  });
});
