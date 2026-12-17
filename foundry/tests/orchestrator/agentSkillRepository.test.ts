import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AgentSkillRepository,
  mapAgentSkillToDocument,
  type AgentSkill,
} from "../../src/orchestrator/agentSkillRepository.js";

function makeSkill(overrides: Partial<AgentSkill> = {}): AgentSkill {
  return {
    id: "skill-1",
    repoSlug: "org/repo",
    name: "db-migrations",
    description: "How to write safe database migrations",
    taskCategory: "database",
    skillMarkdown: "# DB migrations\nAlways write reversible migrations.",
    utilityScore: 0.5,
    successCount: 2,
    failureCount: 1,
    lastUsedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdAt: new Date("2025-12-01T00:00:00.000Z"),
    archivedAt: null,
    ...overrides,
  } as AgentSkill;
}

function makePrismaMock() {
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
    $transaction: vi.fn(async (cb: (tx: unknown) => unknown) => cb(tx)),
    __tx: tx,
  };
}

describe("mapAgentSkillToDocument", () => {
  it("maps every field from the skill to the document shape", () => {
    const skill = makeSkill({
      id: "s1",
      repoSlug: "org/repo",
      name: "foo",
      description: "bar",
      taskCategory: "cat",
      skillMarkdown: "md",
      utilityScore: 0.7,
      lastUsedAt: new Date("2026-02-01T00:00:00.000Z"),
    });

    const doc = mapAgentSkillToDocument(skill);

    expect(doc).toEqual({
      id: "s1",
      repoSlug: "org/repo",
      name: "foo",
      description: "bar",
      taskCategory: "cat",
      skillMarkdown: "md",
      utilityScore: 0.7,
      lastUsedAt: new Date("2026-02-01T00:00:00.000Z"),
    });
  });

  it("preserves null name and description instead of substituting defaults", () => {
    const skill = makeSkill({ name: null, description: null } as Partial<AgentSkill>);

    const doc = mapAgentSkillToDocument(skill);

    expect(doc.name).toBeNull();
    expect(doc.description).toBeNull();
  });
});

describe("AgentSkillRepository", () => {
  let prisma: ReturnType<typeof makePrismaMock>;
  let repo: AgentSkillRepository;

  beforeEach(() => {
    prisma = makePrismaMock();
    repo = new AgentSkillRepository(prisma as never);
  });

  describe("create", () => {
    it("creates a skill with zeroed counters and score", async () => {
      prisma.agentSkill.create.mockResolvedValue(makeSkill());

      await repo.create({
        repoSlug: "org/repo",
        name: "foo",
        description: "bar",
        taskCategory: "cat",
        skillMarkdown: "md",
      });

      expect(prisma.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "org/repo",
          name: "foo",
          description: "bar",
          taskCategory: "cat",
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
      prisma.agentSkill.findUnique.mockResolvedValue(makeSkill({ id: "found" }));

      const result = await repo.findById("found");

      expect(prisma.agentSkill.findUnique).toHaveBeenCalledWith({ where: { id: "found" } });
      expect(result!.id).toBe("found");
    });

    it("returns null when not found", async () => {
      prisma.agentSkill.findUnique.mockResolvedValue(null);

      const result = await repo.findById("missing");

      expect(result).toBeNull();
    });
  });

  describe("findByRepoCategoryNearTime", () => {
    it("queries within the default +/-5s window and returns the match", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(makeSkill());
      const around = new Date("2026-01-01T00:00:10.000Z");

      const result = await repo.findByRepoCategoryNearTime("org/repo", "database", around);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "org/repo",
          taskCategory: "database",
          createdAt: {
            gte: new Date("2026-01-01T00:00:05.000Z"),
            lte: new Date("2026-01-01T00:00:15.000Z"),
          },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(result).not.toBeNull();
    });

    it("honors a custom window size", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(null);
      const around = new Date("2026-01-01T00:00:10.000Z");

      const result = await repo.findByRepoCategoryNearTime("org/repo", "database", around, 1000);

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: {
          repoSlug: "org/repo",
          taskCategory: "database",
          createdAt: {
            gte: new Date("2026-01-01T00:00:09.000Z"),
            lte: new Date("2026-01-01T00:00:11.000Z"),
          },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(result).toBeNull();
    });
  });

  describe("findActiveByRepo", () => {
    it("queries non-archived skills for the repo", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([makeSkill()]);

      const result = await repo.findActiveByRepo("org/repo");

      expect(prisma.agentSkill.findMany).toHaveBeenCalledWith({
        where: { repoSlug: "org/repo", archivedAt: null },
      });
      expect(result).toHaveLength(1);
    });

    it("returns an empty array when there are none", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([]);

      const result = await repo.findActiveByRepo("org/repo");

      expect(result).toEqual([]);
    });
  });

  describe("countActiveByRepo", () => {
    it("returns the count from prisma", async () => {
      prisma.agentSkill.count.mockResolvedValue(4);

      const result = await repo.countActiveByRepo("org/repo");

      expect(prisma.agentSkill.count).toHaveBeenCalledWith({
        where: { repoSlug: "org/repo", archivedAt: null },
      });
      expect(result).toBe(4);
    });
  });

  describe("findLowestUtilityActive", () => {
    it("orders by utilityScore then lastUsedAt ascending", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(makeSkill({ id: "lowest" }));

      const result = await repo.findLowestUtilityActive("org/repo");

      expect(prisma.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "org/repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(result!.id).toBe("lowest");
    });

    it("returns null when there are no active skills", async () => {
      prisma.agentSkill.findFirst.mockResolvedValue(null);

      const result = await repo.findLowestUtilityActive("org/repo");

      expect(result).toBeNull();
    });
  });

  describe("archiveById", () => {
    it("sets archivedAt to a Date", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill());

      await repo.archiveById("skill-1");

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: { archivedAt: expect.any(Date) },
      });
    });
  });

  describe("findTopKByRelevance", () => {
    it("scores and ranks active skills by relevance to the query", async () => {
      const dbSkill = makeSkill({
        id: "db",
        taskCategory: "database migrations",
        skillMarkdown: "database migration guidance",
        name: "db-migrations",
        description: "database migration tips",
      });
      const uiSkill = makeSkill({
        id: "ui",
        taskCategory: "frontend styling",
        skillMarkdown: "css and layout tips",
        name: "frontend-styling",
        description: "frontend styling tips",
      });
      prisma.agentSkill.findMany.mockResolvedValue([uiSkill, dbSkill]);

      const result = await repo.findTopKByRelevance("org/repo", "database migration", 2);

      expect(result).toHaveLength(2);
      expect(result[0].id).toBe("db");
      expect(result.map((d) => d.id).sort()).toEqual(["db", "ui"]);
    });

    it("caps k at the MAX_SKILLS_INJECTED env limit", async () => {
      const skills = Array.from({ length: 5 }, (_, i) =>
        makeSkill({ id: `s${i}`, taskCategory: `cat${i}` }),
      );
      prisma.agentSkill.findMany.mockResolvedValue(skills);

      const result = await repo.findTopKByRelevance("org/repo", "cat", 10);

      expect(result.length).toBeLessThanOrEqual(3);
    });

    it("returns an empty array when there are no active skills", async () => {
      prisma.agentSkill.findMany.mockResolvedValue([]);

      const result = await repo.findTopKByRelevance("org/repo", "anything", 3);

      expect(result).toEqual([]);
    });
  });

  describe("incrementSuccess", () => {
    it("increments successCount and recomputes utilityScore inside a transaction", async () => {
      const existing = makeSkill({ id: "skill-1", successCount: 2, failureCount: 1 });
      prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
      prisma.__tx.agentSkill.update.mockResolvedValue(
        makeSkill({ id: "skill-1", successCount: 3, utilityScore: 3 / 5 }),
      );

      const result = await repo.incrementSuccess("skill-1");

      expect(prisma.__tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: "skill-1" },
      });
      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          successCount: 3,
          utilityScore: 3 / 5,
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.successCount).toBe(3);
    });
  });

  describe("incrementFailure", () => {
    it("increments failureCount and recomputes utilityScore inside a transaction", async () => {
      const existing = makeSkill({ id: "skill-1", successCount: 2, failureCount: 1 });
      prisma.__tx.agentSkill.findUniqueOrThrow.mockResolvedValue(existing);
      prisma.__tx.agentSkill.update.mockResolvedValue(
        makeSkill({ id: "skill-1", failureCount: 2, utilityScore: 2 / 5 }),
      );

      const result = await repo.incrementFailure("skill-1");

      expect(prisma.__tx.agentSkill.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: "skill-1" },
      });
      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "skill-1" },
        data: {
          failureCount: 2,
          utilityScore: 2 / 5,
          lastUsedAt: expect.any(Date),
        },
      });
      expect(result.failureCount).toBe(2);
    });
  });

  describe("archiveIfLowUtility", () => {
    it("archives the skill when utility is below threshold and uses are at the minimum", async () => {
      prisma.agentSkill.update.mockResolvedValue(makeSkill());
      const skill = makeSkill({ utilityScore: 0.1, successCount: 1, failureCount: 4 });

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).toHaveBeenCalledWith({
        where: { id: skill.id },
        data: { archivedAt: expect.any(Date) },
      });
    });

    it("does not archive when utility is at or above the threshold", async () => {
      const skill = makeSkill({ utilityScore: 0.2, successCount: 3, failureCount: 2 });

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });

    it("does not archive when total uses are below the minimum, even with low utility", async () => {
      const skill = makeSkill({ utilityScore: 0.05, successCount: 1, failureCount: 1 });

      await repo.archiveIfLowUtility(skill);

      expect(prisma.agentSkill.update).not.toHaveBeenCalled();
    });
  });

  describe("displaceAndCreate", () => {
    it("archives the lowest-utility skill and creates a new one in a transaction", async () => {
      const lowest = makeSkill({ id: "lowest", utilityScore: 0.1 });
      const created = makeSkill({ id: "new-skill" });
      prisma.__tx.agentSkill.findFirst.mockResolvedValue(lowest);
      prisma.__tx.agentSkill.update.mockResolvedValue({ ...lowest, archivedAt: new Date() });
      prisma.__tx.agentSkill.create.mockResolvedValue(created);

      const result = await repo.displaceAndCreate("org/repo", {
        name: "new",
        description: "new desc",
        taskCategory: "cat",
        skillMarkdown: "md",
      });

      expect(prisma.__tx.agentSkill.findFirst).toHaveBeenCalledWith({
        where: { repoSlug: "org/repo", archivedAt: null },
        orderBy: [{ utilityScore: "asc" }, { lastUsedAt: "asc" }],
      });
      expect(prisma.__tx.agentSkill.update).toHaveBeenCalledWith({
        where: { id: "lowest" },
        data: { archivedAt: expect.any(Date) },
      });
      expect(prisma.__tx.agentSkill.create).toHaveBeenCalledWith({
        data: {
          repoSlug: "org/repo",
          name: "new",
          description: "new desc",
          taskCategory: "cat",
          skillMarkdown: "md",
          utilityScore: 0.0,
          successCount: 0,
          failureCount: 0,
        },
      });
      expect(result).toEqual({ newSkill: created, displacedSkillId: "lowest" });
    });

    it("throws when there is no active skill to displace", async () => {
      prisma.__tx.agentSkill.findFirst.mockResolvedValue(null);

      await expect(
        repo.displaceAndCreate("org/repo", {
          name: "new",
          description: "new desc",
          taskCategory: "cat",
          skillMarkdown: "md",
        }),
      ).rejects.toThrow("No active skills found for repo org/repo to displace");

      expect(prisma.__tx.agentSkill.update).not.toHaveBeenCalled();
      expect(prisma.__tx.agentSkill.create).not.toHaveBeenCalled();
    });
  });
});
