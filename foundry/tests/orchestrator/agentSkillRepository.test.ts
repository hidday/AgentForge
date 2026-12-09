import { describe, it, expect, vi } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
} from "../../src/orchestrator/agentSkillRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "deploy-helper",
    description: "Helps with deploys",
    taskCategory: "deployment",
    skillMarkdown: "# Deploy helper\nRun the deploy script.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    archivedAt: null,
    createdAt: new Date(),
    lastUsedAt: new Date(),
    ...overrides,
  };
}

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    agentSkill: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      ...overrides,
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb({
      agentSkill: overrides.agentSkill ?? {},
    })),
  } as unknown as PrismaClient;
}

describe("mapAgentSkillToDocument", () => {
  it("maps a skill row to its SkillDocument shape", () => {
    const skill = makeSkill();
    const doc = mapAgentSkillToDocument(skill);

    expect(doc).toEqual({
      id: "skill-1",
      repoSlug: "test-repo",
      name: "deploy-helper",
      description: "Helps with deploys",
      taskCategory: "deployment",
      skillMarkdown: skill.skillMarkdown,
      utilityScore: 0.5,
      lastUsedAt: skill.lastUsedAt,
    });
  });
});

describe("AgentSkillRepository basic CRUD", () => {
  it("create() seeds utilityScore/successCount/failureCount to zero", async () => {
    const created = makeSkill();
    const prisma = makePrisma({ create: vi.fn().mockResolvedValue(created) });
    const repo = new AgentSkillRepository(prisma);

    await repo.create({
      repoSlug: "test-repo",
      name: "deploy-helper",
      description: "Helps with deploys",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy helper",
    });

    expect(prisma.agentSkill.create).toHaveBeenCalledWith({
      data: {
        repoSlug: "test-repo",
        name: "deploy-helper",
        description: "Helps with deploys",
        taskCategory: "deployment",
        skillMarkdown: "# Deploy helper",
        utilityScore: 0.0,
        successCount: 0,
        failureCount: 0,
      },
    });
  });

  it("findById() returns null when the skill does not exist", async () => {
    const prisma = makePrisma({ findUnique: vi.fn().mockResolvedValue(null) });
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.findById("missing")).toBeNull();
    expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "missing" } });
  });

  it("findByRepoCategoryNearTime() builds a window using the default 5s tolerance", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(makeSkill()) });
    const repo = new AgentSkillRepository(prisma);
    const around = new Date("2025-06-01T12:00:00Z");

    await repo.findByRepoCategoryNearTime("test-repo", "deployment", around);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "test-repo",
        taskCategory: "deployment",
        createdAt: {
          gte: new Date("2025-06-01T11:59:55Z"),
          lte: new Date("2025-06-01T12:00:05Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findByRepoCategoryNearTime() honours a custom windowMs", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(null) });
    const repo = new AgentSkillRepository(prisma);
    const around = new Date("2025-06-01T12:00:00Z");

    await repo.findByRepoCategoryNearTime("test-repo", "deployment", around, 1000);

    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "test-repo",
        taskCategory: "deployment",
        createdAt: {
          gte: new Date("2025-06-01T11:59:59Z"),
          lte: new Date("2025-06-01T12:00:01Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findActiveByRepo() only queries non-archived skills for the repo", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([makeSkill()]) });
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.findActiveByRepo("test-repo");

    expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
    });
    expect(result).toHaveLength(1);
  });

  it("countActiveByRepo() counts only non-archived skills", async () => {
    const prisma = makePrisma({ count: vi.fn().mockResolvedValue(7) });
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.countActiveByRepo("test-repo")).toBe(7);
    expect(prisma.agentSkill.count).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
    });
  });

  it("findLowestUtilityActive() orders by utilityScore asc, then lastUsedAt asc", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(null) });
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.findLowestUtilityActive("test-repo")).toBeNull();
    expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
  });

  it("archiveById() sets archivedAt to a Date", async () => {
    const prisma = makePrisma({ update: vi.fn().mockResolvedValue(makeSkill()) });
    const repo = new AgentSkillRepository(prisma);

    await repo.archiveById("skill-1");

    const call = (prisma.agentSkill.update as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(call.where).toEqual({ id: "skill-1" });
    expect(call.data.archivedAt).toBeInstanceOf(Date);
  });
});

describe("AgentSkillRepository.findTopKByRelevance", () => {
  it("returns the top-k skills ranked by relevance to the query, capped by MAX_SKILLS_INJECTED (3)", async () => {
    const skills = [
      makeSkill({
        id: "s-zero",
        name: null,
        description: null,
        taskCategory: "",
        skillMarkdown: "",
      }),
      makeSkill({ id: "s-high", taskCategory: "deployment", skillMarkdown: "deploy the service to production" }),
      makeSkill({ id: "s-mid", taskCategory: "deployment", skillMarkdown: "general deployment notes" }),
      makeSkill({ id: "s-extra", taskCategory: "deployment", skillMarkdown: "deploy automation pipeline" }),
    ];
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue(skills) });
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.findTopKByRelevance("test-repo", "deploy the service", 10);

    // MAX_SKILLS_INJECTED defaults to 3, so even asking for 10 is capped at 3
    expect(result).toHaveLength(3);
    // s-zero has no overlap with the query at all (score 0) and the other three
    // all score higher, so it must be the one excluded when capped to 3.
    expect(result.map((r) => r.id)).not.toContain("s-zero");
  });

  it("returns fewer results than k when there are fewer active skills", async () => {
    const skills = [makeSkill({ id: "only-one" })];
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue(skills) });
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.findTopKByRelevance("test-repo", "anything", 3);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("only-one");
  });

  it("returns an empty array when the repo has no active skills", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new AgentSkillRepository(prisma);

    expect(await repo.findTopKByRelevance("test-repo", "anything", 3)).toEqual([]);
  });
});

describe("AgentSkillRepository.incrementSuccess / incrementFailure", () => {
  it("incrementSuccess() recomputes utilityScore as successCount / (successCount + failureCount + 1)", async () => {
    const existing = makeSkill({ successCount: 2, failureCount: 1 });
    const updated = makeSkill({ successCount: 3, failureCount: 1, utilityScore: 3 / 5 });
    const tx = {
      agentSkill: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(existing),
        update: vi.fn().mockResolvedValue(updated),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaClient;
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.incrementSuccess("skill-1");

    expect(tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({ where: { id: "skill-1" } });
    const updateCall = tx.agentSkill.update.mock.calls[0][0];
    expect(updateCall.where).toEqual({ id: "skill-1" });
    expect(updateCall.data.successCount).toBe(3);
    expect(updateCall.data.utilityScore).toBeCloseTo(3 / 5);
    expect(updateCall.data.lastUsedAt).toBeInstanceOf(Date);
    expect(result.utilityScore).toBeCloseTo(3 / 5);
  });

  it("incrementFailure() recomputes utilityScore as successCount / (successCount + failureCount + 1)", async () => {
    const existing = makeSkill({ successCount: 2, failureCount: 1 });
    const updated = makeSkill({ successCount: 2, failureCount: 2, utilityScore: 2 / 5 });
    const tx = {
      agentSkill: {
        findUniqueOrThrow: vi.fn().mockResolvedValue(existing),
        update: vi.fn().mockResolvedValue(updated),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaClient;
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.incrementFailure("skill-1");

    const updateCall = tx.agentSkill.update.mock.calls[0][0];
    expect(updateCall.data.failureCount).toBe(2);
    expect(updateCall.data.utilityScore).toBeCloseTo(2 / 5);
    expect(result.utilityScore).toBeCloseTo(2 / 5);
  });
});

describe("AgentSkillRepository.archiveIfLowUtility", () => {
  it("archives the skill once utilityScore < 0.2 AND total uses >= 5", async () => {
    const prisma = makePrisma({ update: vi.fn().mockResolvedValue(makeSkill()) });
    const repo = new AgentSkillRepository(prisma);
    const lowUtilitySkill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

    await repo.archiveIfLowUtility(lowUtilitySkill);

    expect(prisma.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("does NOT archive when utilityScore is low but total uses is below the 5-use threshold", async () => {
    const prisma = makePrisma({ update: vi.fn() });
    const repo = new AgentSkillRepository(prisma);
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 2 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });

  it("does NOT archive when utilityScore is at or above the 0.2 threshold even with many uses", async () => {
    const prisma = makePrisma({ update: vi.fn() });
    const repo = new AgentSkillRepository(prisma);
    const skill = makeSkill({ utilityScore: 0.2, successCount: 5, failureCount: 5 });

    await repo.archiveIfLowUtility(skill);

    expect(prisma.agentSkill.update).not.toHaveBeenCalled();
  });
});

describe("AgentSkillRepository.displaceAndCreate", () => {
  it("archives the lowest-utility active skill and creates the new one in the same transaction", async () => {
    const lowestUtility = makeSkill({ id: "skill-old", utilityScore: 0.05 });
    const newSkillRow = makeSkill({ id: "skill-new", name: "new-skill" });
    const tx = {
      agentSkill: {
        findFirst: vi.fn().mockResolvedValue(lowestUtility),
        update: vi.fn().mockResolvedValue(lowestUtility),
        create: vi.fn().mockResolvedValue(newSkillRow),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaClient;
    const repo = new AgentSkillRepository(prisma);

    const result = await repo.displaceAndCreate("test-repo", {
      name: "new-skill",
      description: "desc",
      taskCategory: "deployment",
      skillMarkdown: "# New",
    });

    expect(tx.agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "test-repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
    expect(tx.agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-old" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(tx.agentSkill.create).toHaveBeenCalledWith({
      data: {
        repoSlug: "test-repo",
        name: "new-skill",
        description: "desc",
        taskCategory: "deployment",
        skillMarkdown: "# New",
        utilityScore: 0.0,
        successCount: 0,
        failureCount: 0,
      },
    });
    expect(result).toEqual({ newSkill: newSkillRow, displacedSkillId: "skill-old" });
  });

  it("throws when there is no active skill left to displace", async () => {
    const tx = {
      agentSkill: {
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
        create: vi.fn(),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(tx)),
    } as unknown as PrismaClient;
    const repo = new AgentSkillRepository(prisma);

    await expect(
      repo.displaceAndCreate("empty-repo", {
        name: "new-skill",
        description: "desc",
        taskCategory: "deployment",
        skillMarkdown: "# New",
      }),
    ).rejects.toThrow("No active skills found for repo empty-repo to displace");

    expect(tx.agentSkill.update).not.toHaveBeenCalled();
    expect(tx.agentSkill.create).not.toHaveBeenCalled();
  });
});
