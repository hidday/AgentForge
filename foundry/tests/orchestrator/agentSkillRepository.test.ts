import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "Fix flaky test",
    description: "Handles flaky test retries",
    taskCategory: "testing",
    skillMarkdown: "# Fix flaky test\nRetry with backoff.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    lastUsedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    archivedAt: null,
    ...overrides,
  } as AgentSkill;
}

function buildPrisma() {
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
    // Interactive transaction: invoke fn with a tx client that proxies to the
    // same mocked agentSkill methods, matching how the real Prisma client's
    // transaction callback works.
    $transaction: vi.fn((fn: (tx: { agentSkill: typeof agentSkill }) => unknown) =>
      fn({ agentSkill }),
    ),
  };
}

describe("mapAgentSkillToDocument", () => {
  it("maps an AgentSkill row to a SkillDocument with the same identifying fields", () => {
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

describe("AgentSkillRepository.create", () => {
  it("creates a skill with zeroed counters and utility score", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.create.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as never);

    await repo.create({
      repoSlug: "test-repo",
      name: "Fix flaky test",
      description: "d",
      taskCategory: "testing",
      skillMarkdown: "m",
    });

    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: {
        repoSlug: "test-repo",
        name: "Fix flaky test",
        description: "d",
        taskCategory: "testing",
        skillMarkdown: "m",
        utilityScore: 0.0,
        successCount: 0,
        failureCount: 0,
      },
    });
  });
});

describe("AgentSkillRepository.findById", () => {
  it("returns the skill when found", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findUnique.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.findById("skill-1");
    expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "skill-1" } });
    expect(result?.id).toBe("skill-1");
  });

  it("returns null when not found", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findUnique.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma as never);
    expect(await repo.findById("missing")).toBeNull();
  });
});

describe("AgentSkillRepository.findByRepoCategoryNearTime", () => {
  it("queries within the default +/-5s window and orders by createdAt desc", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
    const repo = new AgentSkillRepository(prisma as never);
    const around = new Date("2026-01-01T00:00:10.000Z");

    const result = await repo.findByRepoCategoryNearTime("test-repo", "testing", around);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "test-repo",
        taskCategory: "testing",
        createdAt: {
          gte: new Date("2026-01-01T00:00:05.000Z"),
          lte: new Date("2026-01-01T00:00:15.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.id).toBe("skill-1");
  });

  it("respects a custom window size", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma as never);
    const around = new Date("2026-01-01T00:00:10.000Z");

    await repo.findByRepoCategoryNearTime("test-repo", "testing", around, 1000);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: {
            gte: new Date("2026-01-01T00:00:09.000Z"),
            lte: new Date("2026-01-01T00:00:11.000Z"),
          },
        }),
      }),
    );
  });

  it("returns null when nothing matches", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma as never);
    expect(await repo.findByRepoCategoryNearTime("test-repo", "testing", new Date())).toBeNull();
  });
});

describe("AgentSkillRepository.findActiveByRepo", () => {
  it("queries non-archived skills for the repo", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.findActiveByRepo("test-repo");

    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
    });
    expect(result).toHaveLength(1);
  });
});

describe("AgentSkillRepository.countActiveByRepo", () => {
  it("counts non-archived skills for the repo", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.count.mockResolvedValue(4);
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.countActiveByRepo("test-repo");

    expect(prisma.agentSkill.count).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
    });
    expect(result).toBe(4);
  });
});

describe("AgentSkillRepository.findLowestUtilityActive", () => {
  it("orders by utilityScore asc then lastUsedAt asc", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findFirst.mockResolvedValue(makeSkill({ utilityScore: 0.1 }));
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.findLowestUtilityActive("test-repo");

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
    expect(result?.utilityScore).toBe(0.1);
  });

  it("returns null when there are no active skills", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma as never);
    expect(await repo.findLowestUtilityActive("test-repo")).toBeNull();
  });
});

describe("AgentSkillRepository.archiveById", () => {
  it("sets archivedAt to the current time", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.update.mockResolvedValue(makeSkill({ archivedAt: new Date() }));
    const repo = new AgentSkillRepository(prisma as never);

    await repo.archiveById("skill-1");

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });
});

describe("AgentSkillRepository.findTopKByRelevance", () => {
  it("scores active skills by relevance and returns the top k as SkillDocuments", async () => {
    const prisma = buildPrisma();
    const relevant = makeSkill({
      id: "relevant",
      taskCategory: "testing",
      skillMarkdown: "fix the flaky integration test suite",
    });
    const irrelevant = makeSkill({
      id: "irrelevant",
      taskCategory: "deployment",
      skillMarkdown: "roll out the canary release process",
    });
    prisma.agentSkill.findMany.mockResolvedValue([irrelevant, relevant]);
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.findTopKByRelevance("test-repo", "fix flaky integration test", 5);

    expect(result[0].id).toBe("relevant");
  });

  it("caps k at env.MAX_SKILLS_INJECTED even when a larger k is requested", async () => {
    const prisma = buildPrisma();
    const skills = Array.from({ length: 5 }, (_, i) =>
      makeSkill({ id: `skill-${i}`, skillMarkdown: `content ${i}` }),
    );
    prisma.agentSkill.findMany.mockResolvedValue(skills);
    const repo = new AgentSkillRepository(prisma as never);

    // env.MAX_SKILLS_INJECTED defaults to 3 (see src/config/env.ts); requesting
    // 100 must still be capped there.
    const result = await repo.findTopKByRelevance("test-repo", "content", 100);

    expect(result.length).toBeLessThanOrEqual(3);
  });

  it("returns an empty array when the repo has no active skills", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findMany.mockResolvedValue([]);
    const repo = new AgentSkillRepository(prisma as never);

    expect(await repo.findTopKByRelevance("test-repo", "anything", 3)).toEqual([]);
  });
});

describe("AgentSkillRepository.incrementSuccess", () => {
  it("increments successCount, recomputes utilityScore, and bumps lastUsedAt inside a transaction", async () => {
    const prisma = buildPrisma();
    const existing = makeSkill({ successCount: 2, failureCount: 1 });
    prisma.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
    prisma.agentSkill.update.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...existing, ...args.data }),
    );
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.incrementSuccess("skill-1");

    expect(prisma.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "skill-1" } });
    // newSuccessCount = 3, utility = 3 / (3 + 1 + 1) = 0.6
    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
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

describe("AgentSkillRepository.incrementFailure", () => {
  it("increments failureCount, recomputes utilityScore, and bumps lastUsedAt inside a transaction", async () => {
    const prisma = buildPrisma();
    const existing = makeSkill({ successCount: 2, failureCount: 1 });
    prisma.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
    prisma.agentSkill.update.mockImplementation((args: { data: Record<string, unknown> }) =>
      Promise.resolve({ ...existing, ...args.data }),
    );
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.incrementFailure("skill-1");

    // newFailureCount = 2, utility = 2 / (2 + 2 + 1) = 0.4
    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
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
  it("archives the skill when utility is below 0.2 and it has at least 5 total uses", async () => {
    const prisma = buildPrisma();
    const repo = new AgentSkillRepository(prisma as never);
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: skill.id },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("does not archive when utility is low but total uses are below 5", async () => {
    const prisma = buildPrisma();
    const repo = new AgentSkillRepository(prisma as never);
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 2 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("does not archive when utility is at or above 0.2, regardless of use count", async () => {
    const prisma = buildPrisma();
    const repo = new AgentSkillRepository(prisma as never);
    const skill = makeSkill({ utilityScore: 0.2, successCount: 5, failureCount: 5 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });
});

describe("AgentSkillRepository.displaceAndCreate", () => {
  it("archives the lowest-utility active skill and creates the new one inside one transaction", async () => {
    const prisma = buildPrisma();
    const lowest = makeSkill({ id: "low-util", utilityScore: 0.05 });
    const created = makeSkill({ id: "new-skill" });
    prisma.agentSkill.findFirst.mockResolvedValue(lowest);
    prisma.agentSkill.create.mockResolvedValue(created);
    const repo = new AgentSkillRepository(prisma as never);

    const result = await repo.displaceAndCreate("test-repo", {
      name: "New skill",
      description: "d",
      taskCategory: "testing",
      skillMarkdown: "m",
    });

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "low-util" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: {
        repoSlug: "test-repo",
        name: "New skill",
        description: "d",
        taskCategory: "testing",
        skillMarkdown: "m",
        utilityScore: 0.0,
        successCount: 0,
        failureCount: 0,
      },
    });
    expect(result.newSkill.id).toBe("new-skill");
    expect(result.displacedSkillId).toBe("low-util");
  });

  it("throws when the repo has no active skills to displace", async () => {
    const prisma = buildPrisma();
    prisma.agentSkill.findFirst.mockResolvedValue(null);
    const repo = new AgentSkillRepository(prisma as never);

    await expect(
      repo.displaceAndCreate("test-repo", {
        name: "New skill",
        description: "d",
        taskCategory: "testing",
        skillMarkdown: "m",
      }),
    ).rejects.toThrow(/No active skills found for repo test-repo to displace/);
    expect(prisma.agentSkill.create).not.toHaveBeenCalled();
  });
});
