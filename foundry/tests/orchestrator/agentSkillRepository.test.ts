import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
} from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "acme/app",
    name: "deploy-helper",
    description: "Helps deploy the app",
    taskCategory: "deployment",
    skillMarkdown: "# Deploy\nRun the deploy script.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    archivedAt: null,
    lastUsedAt: new Date("2026-01-01"),
    createdAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makeFakePrisma() {
  const agentSkill = {
    create: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    update: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  };
  const fakePrisma = {
    agentSkill,
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({ agentSkill })),
  };
  return fakePrisma;
}

describe("mapAgentSkillToDocument", () => {
  it("maps an AgentSkill row to the public SkillDocument shape", () => {
    const skill = makeSkill();
    const doc = mapAgentSkillToDocument(skill);

    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "acme/app",
      name: "deploy-helper",
      description: "Helps deploy the app",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy\nRun the deploy script.",
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository.create", () => {
  it("creates a skill with zeroed counters and utility score", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.create.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    await repo.create({
      repoSlug: "acme/app",
      name: "deploy-helper",
      description: "Helps deploy the app",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy",
    });

    expect(fakePrisma.agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        repoSlug: "acme/app",
        utilityScore: 0.0,
        successCount: 0,
        failureCount: 0,
      }),
    });
  });
});

describe("AgentSkillRepository.findById / findByRepoCategoryNearTime", () => {
  it("findById returns null when no skill matches", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findUnique.mockResolvedValue(null);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findById("missing")).toBeNull();
  });

  it("findByRepoCategoryNearTime queries a time window around the given date", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const around = new Date("2026-01-01T00:00:10.000Z");
    await repo.findByRepoCategoryNearTime("acme/app", "deployment", around, 5000);

    expect(fakePrisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "acme/app",
        taskCategory: "deployment",
        createdAt: {
          gte: new Date("2026-01-01T00:00:05.000Z"),
          lte: new Date("2026-01-01T00:00:15.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findByRepoCategoryNearTime defaults the window to 5000ms", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const around = new Date("2026-01-01T00:00:10.000Z");
    await repo.findByRepoCategoryNearTime("acme/app", "deployment", around);

    expect(fakePrisma.agentSkill.findFirst).toHaveBeenCalledWith(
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
});

describe("AgentSkillRepository.findActiveByRepo / countActiveByRepo", () => {
  it("findActiveByRepo filters out archived skills", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const skills = await repo.findActiveByRepo("acme/app");

    expect(fakePrisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "acme/app", archivedAt: null },
    });
    expect(skills).toHaveLength(1);
  });

  it("countActiveByRepo returns the active count", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.count.mockResolvedValue(4);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.countActiveByRepo("acme/app")).toBe(4);
  });
});

describe("AgentSkillRepository.findLowestUtilityActive / archiveById", () => {
  it("orders by utilityScore then lastUsedAt ascending", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findFirst.mockResolvedValue(makeSkill({ utilityScore: 0.1 }));
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const skill = await repo.findLowestUtilityActive("acme/app");

    expect(fakePrisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "acme/app", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
    expect(skill?.utilityScore).toBe(0.1);
  });

  it("returns null when there are no active skills", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findLowestUtilityActive("acme/app")).toBeNull();
  });

  it("archiveById sets archivedAt to a Date", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    await repo.archiveById("skill-1");

    expect(fakePrisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });
});

describe("AgentSkillRepository.findTopKByRelevance", () => {
  it("ranks active skills by relevance to the query and returns the top k", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findMany.mockResolvedValue([
      makeSkill({ id: "s-low", taskCategory: "unrelated-topic", skillMarkdown: "nothing matches" }),
      makeSkill({
        id: "s-high",
        taskCategory: "database-migration",
        skillMarkdown: "database migration steps",
      }),
    ]);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const results = await repo.findTopKByRelevance("acme/app", "database migration", 1);

    expect(results).toHaveLength(1);
    expect(results[0].id).toBe("s-high");
  });

  it("caps k at env.MAX_SKILLS_INJECTED even when a larger k is requested", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findMany.mockResolvedValue([
      makeSkill({ id: "s1" }),
      makeSkill({ id: "s2" }),
      makeSkill({ id: "s3" }),
      makeSkill({ id: "s4" }),
      makeSkill({ id: "s5" }),
    ]);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const results = await repo.findTopKByRelevance("acme/app", "deployment", 50);

    expect(results.length).toBeLessThanOrEqual(3);
  });

  it("returns an empty array when there are no active skills", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findMany.mockResolvedValue([]);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findTopKByRelevance("acme/app", "anything", 3)).toEqual([]);
  });
});

describe("AgentSkillRepository.incrementSuccess / incrementFailure", () => {
  it("incrementSuccess increases successCount and recomputes utilityScore", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findUniqueOrThrow.mockResolvedValue(
      makeSkill({ successCount: 2, failureCount: 1 }),
    );
    fakePrisma.agentSkill.update.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve(makeSkill({ ...args.data })),
    );
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const result = await repo.incrementSuccess("skill-1");

    // newSuccessCount = 3, utility = 3 / (3 + 1 + 1) = 0.6
    expect(fakePrisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: {
        successCount: 3,
        utilityScore: 0.6,
        lastUsedAt: expect.any(Date),
      },
    });
    expect(result.successCount).toBe(3);
  });

  it("incrementFailure increases failureCount and recomputes utilityScore", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findUniqueOrThrow.mockResolvedValue(
      makeSkill({ successCount: 2, failureCount: 1 }),
    );
    fakePrisma.agentSkill.update.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve(makeSkill({ ...args.data })),
    );
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const result = await repo.incrementFailure("skill-1");

    // newFailureCount = 2, utility = 2 / (2 + 2 + 1) = 0.4
    expect(fakePrisma.agentSkill.update).toHaveBeenCalledWith({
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

describe("AgentSkillRepository.archiveIfLowUtility", () => {
  it("archives a skill with low utility and enough uses", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    await repo.archiveIfLowUtility(makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 }));

    expect(fakePrisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("does not archive when utility is low but total uses are below 5", async () => {
    const fakePrisma = makeFakePrisma();
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    await repo.archiveIfLowUtility(makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 2 }));

    expect(fakePrisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("does not archive when utility is at or above the 0.2 threshold", async () => {
    const fakePrisma = makeFakePrisma();
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    await repo.archiveIfLowUtility(makeSkill({ utilityScore: 0.2, successCount: 3, failureCount: 3 }));

    expect(fakePrisma.agentSkill.update).not.toHaveBeenCalled();
  });
});

describe("AgentSkillRepository.displaceAndCreate", () => {
  it("archives the lowest-utility active skill and creates the new one", async () => {
    const fakePrisma = makeFakePrisma();
    const lowest = makeSkill({ id: "skill-low", utilityScore: 0.05 });
    fakePrisma.agentSkill.findFirst.mockResolvedValue(lowest);
    fakePrisma.agentSkill.update.mockResolvedValue({ ...lowest, archivedAt: new Date() });
    fakePrisma.agentSkill.create.mockResolvedValue(makeSkill({ id: "skill-new" }));
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    const result = await repo.displaceAndCreate("acme/app", {
      name: "new-skill",
      description: "desc",
      taskCategory: "testing",
      skillMarkdown: "# New",
    });

    expect(fakePrisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-low" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(result.displacedSkillId).toBe("skill-low");
    expect(result.newSkill.id).toBe("skill-new");
  });

  it("throws when there are no active skills to displace", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(fakePrisma as unknown as PrismaClient);

    await expect(
      repo.displaceAndCreate("acme/app", {
        name: "new-skill",
        description: "desc",
        taskCategory: "testing",
        skillMarkdown: "# New",
      }),
    ).rejects.toThrow("No active skills found for repo acme/app to displace");
    expect(fakePrisma.agentSkill.create).not.toHaveBeenCalled();
  });
});
