import { describe, it, expect, vi, beforeEach } from "vitest";
import { AgentSkillRepository, mapAgentSkillToDocument } from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "org/repo",
    name: "fix-flaky-tests",
    description: "How to stabilize flaky tests",
    taskCategory: "testing",
    skillMarkdown: "# Fix flaky tests\nRetry with backoff.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    archivedAt: null,
    createdAt: new Date("2024-01-01T00:00:00Z"),
    lastUsedAt: new Date("2024-01-02T00:00:00Z"),
    ...overrides,
  };
}

describe("AgentSkillRepository", () => {
  let agentSkill: {
    create: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    findUniqueOrThrow: ReturnType<typeof vi.fn>;
    create2: ReturnType<typeof vi.fn>;
  };
  let txAgentSkill: {
    findUniqueOrThrow: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  };
  let prisma: {
    agentSkill: typeof agentSkill;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let repo: AgentSkillRepository;

  beforeEach(() => {
    agentSkill = {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create2: vi.fn(),
    };
    txAgentSkill = {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
    };
    prisma = {
      agentSkill,
      $transaction: vi.fn(async (cb: (tx: { agentSkill: typeof txAgentSkill }) => unknown) =>
        cb({ agentSkill: txAgentSkill }),
      ),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    repo = new AgentSkillRepository(prisma as any);
  });

  it("create() seeds utility/success/failure counters to zero", async () => {
    agentSkill.create.mockResolvedValue(makeSkill());
    await repo.create({
      repoSlug: "org/repo",
      name: "n",
      description: "d",
      taskCategory: "testing",
      skillMarkdown: "md",
    });
    expect(agentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ utilityScore: 0.0, successCount: 0, failureCount: 0 }),
    });
  });

  it("findById() returns null when missing", async () => {
    agentSkill.findUnique.mockResolvedValue(null);
    expect(await repo.findById("missing")).toBeNull();
  });

  it("findByRepoCategoryNearTime() queries a time window around the given instant", async () => {
    agentSkill.findFirst.mockResolvedValue(makeSkill());
    const around = new Date("2024-01-01T00:00:05.000Z");
    await repo.findByRepoCategoryNearTime("org/repo", "testing", around, 2000);
    expect(agentSkill.findFirst).toHaveBeenCalledWith({
      where: {
        repoSlug: "org/repo",
        taskCategory: "testing",
        createdAt: {
          gte: new Date("2024-01-01T00:00:03.000Z"),
          lte: new Date("2024-01-01T00:00:07.000Z"),
        },
      },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findByRepoCategoryNearTime() defaults the window to 5000ms", async () => {
    agentSkill.findFirst.mockResolvedValue(null);
    const around = new Date("2024-01-01T00:00:10.000Z");
    await repo.findByRepoCategoryNearTime("org/repo", "testing", around);
    expect(agentSkill.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          createdAt: {
            gte: new Date("2024-01-01T00:00:05.000Z"),
            lte: new Date("2024-01-01T00:00:15.000Z"),
          },
        }),
      }),
    );
  });

  it("findActiveByRepo() filters to non-archived skills for the repo", async () => {
    agentSkill.findMany.mockResolvedValue([makeSkill()]);
    const result = await repo.findActiveByRepo("org/repo");
    expect(agentSkill.findMany).toHaveBeenCalledWith({ where: { repoSlug: "org/repo", archivedAt: null } });
    expect(result).toHaveLength(1);
  });

  it("countActiveByRepo() delegates to prisma count", async () => {
    agentSkill.count.mockResolvedValue(4);
    expect(await repo.countActiveByRepo("org/repo")).toBe(4);
    expect(agentSkill.count).toHaveBeenCalledWith({ where: { repoSlug: "org/repo", archivedAt: null } });
  });

  it("findLowestUtilityActive() orders by utilityScore then lastUsedAt ascending", async () => {
    agentSkill.findFirst.mockResolvedValue(makeSkill());
    await repo.findLowestUtilityActive("org/repo");
    expect(agentSkill.findFirst).toHaveBeenCalledWith({
      where: { repoSlug: "org/repo", archivedAt: null },
      orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
    });
  });

  it("findLowestUtilityActive() returns null when there are no active skills", async () => {
    agentSkill.findFirst.mockResolvedValue(null);
    expect(await repo.findLowestUtilityActive("org/repo")).toBeNull();
  });

  it("archiveById() sets archivedAt to the current time", async () => {
    agentSkill.update.mockResolvedValue(makeSkill());
    await repo.archiveById("skill-1");
    expect(agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("findTopKByRelevance() ranks skills by relevance and caps at min(k, MAX_SKILLS_INJECTED)", async () => {
    agentSkill.findMany.mockResolvedValue([
      makeSkill({ id: "low", taskCategory: "unrelated", skillMarkdown: "zzz", name: "zzz", description: "zzz" }),
      makeSkill({ id: "high", taskCategory: "testing", skillMarkdown: "flaky test retries", name: "flaky-tests", description: "flaky test handling" }),
    ]);
    // k=10 but MAX_SKILLS_INJECTED defaults to 3, and we only have 2 skills anyway.
    const result = await repo.findTopKByRelevance("org/repo", "testing", 10);
    expect(result[0].id).toBe("high");
    expect(result).toHaveLength(2);
  });

  it("findTopKByRelevance() returns an empty array when the repo has no active skills", async () => {
    agentSkill.findMany.mockResolvedValue([]);
    expect(await repo.findTopKByRelevance("org/repo", "testing", 5)).toEqual([]);
  });

  it("incrementSuccess() recomputes utilityScore from the updated success count inside a transaction", async () => {
    txAgentSkill.findUniqueOrThrow.mockResolvedValue(makeSkill({ successCount: 2, failureCount: 1 }));
    txAgentSkill.update.mockResolvedValue(makeSkill({ successCount: 3 }));
    await repo.incrementSuccess("skill-1");
    expect(txAgentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: {
        successCount: 3,
        utilityScore: 3 / (3 + 1 + 1),
        lastUsedAt: expect.any(Date),
      },
    });
  });

  it("incrementFailure() recomputes utilityScore from the updated failure count inside a transaction", async () => {
    txAgentSkill.findUniqueOrThrow.mockResolvedValue(makeSkill({ successCount: 2, failureCount: 1 }));
    txAgentSkill.update.mockResolvedValue(makeSkill({ failureCount: 2 }));
    await repo.incrementFailure("skill-1");
    expect(txAgentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: {
        failureCount: 2,
        utilityScore: 2 / (2 + 2 + 1),
        lastUsedAt: expect.any(Date),
      },
    });
  });

  it("archiveIfLowUtility() archives when utility is low and usage count meets the threshold", async () => {
    agentSkill.update.mockResolvedValue(makeSkill());
    const skill = makeSkill({ utilityScore: 0.1, successCount: 2, failureCount: 3 });
    await repo.archiveIfLowUtility(skill as never);
    expect(agentSkill.update).toHaveBeenCalledWith({
      where: { id: "skill-1" },
      data: { archivedAt: expect.any(Date) },
    });
  });

  it("archiveIfLowUtility() does not archive when utility is low but usage count is below threshold", async () => {
    const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 1 });
    await repo.archiveIfLowUtility(skill as never);
    expect(agentSkill.update).not.toHaveBeenCalled();
  });

  it("archiveIfLowUtility() does not archive when utility is at/above the threshold", async () => {
    const skill = makeSkill({ utilityScore: 0.2, successCount: 10, failureCount: 10 });
    await repo.archiveIfLowUtility(skill as never);
    expect(agentSkill.update).not.toHaveBeenCalled();
  });

  it("displaceAndCreate() archives the lowest-utility skill and creates the new one in the same transaction", async () => {
    const lowest = makeSkill({ id: "lowest" });
    txAgentSkill.findFirst.mockResolvedValue(lowest);
    txAgentSkill.create.mockResolvedValue(makeSkill({ id: "new-skill" }));

    const result = await repo.displaceAndCreate("org/repo", {
      name: "new",
      description: "d",
      taskCategory: "testing",
      skillMarkdown: "md",
    });

    expect(txAgentSkill.update).toHaveBeenCalledWith({
      where: { id: "lowest" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(txAgentSkill.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ repoSlug: "org/repo", name: "new", utilityScore: 0.0 }),
    });
    expect(result.displacedSkillId).toBe("lowest");
    expect(result.newSkill.id).toBe("new-skill");
  });

  it("displaceAndCreate() throws when the repo has no active skill to displace", async () => {
    txAgentSkill.findFirst.mockResolvedValue(null);
    await expect(
      repo.displaceAndCreate("org/repo", {
        name: "new",
        description: "d",
        taskCategory: "testing",
        skillMarkdown: "md",
      }),
    ).rejects.toThrow("No active skills found for repo org/repo to displace");
    expect(txAgentSkill.create).not.toHaveBeenCalled();
  });
});

describe("mapAgentSkillToDocument", () => {
  it("projects a full AgentSkill row down to the SkillDocument shape", () => {
    const skill = makeSkill({ name: "n", description: "d" });
    const doc = mapAgentSkillToDocument(skill as never);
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
