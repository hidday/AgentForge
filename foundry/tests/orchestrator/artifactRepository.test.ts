import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: { foo: "bar" },
    rawText: "{}",
    createdAt: new Date("2024-01-01"),
    ...overrides,
  };
}

function makePrisma() {
  return {
    aiArtifact: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
  };
}

describe("ArtifactRepository", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: ArtifactRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new ArtifactRepository(prisma as never);
  });

  describe("create", () => {
    it("creates an artifact row with the given params", async () => {
      prisma.aiArtifact.create.mockResolvedValue(makeRow());

      const artifact = await repo.create({
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { foo: "bar" },
        rawText: "{}",
      });

      expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: { foo: "bar" },
          rawText: "{}",
        },
      });
      expect(artifact.id).toBe("artifact-1");
      expect(artifact.type).toBe("Plan");
    });
  });

  describe("findByRunId", () => {
    it("returns artifacts ordered by most recent", async () => {
      prisma.aiArtifact.findMany.mockResolvedValue([makeRow(), makeRow({ id: "artifact-2" })]);

      const artifacts = await repo.findByRunId("run-1");

      expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "desc" },
      });
      expect(artifacts).toHaveLength(2);
    });

    it("returns an empty array when there are none", async () => {
      prisma.aiArtifact.findMany.mockResolvedValue([]);

      const artifacts = await repo.findByRunId("run-empty");

      expect(artifacts).toEqual([]);
    });
  });

  describe("findLatestByType", () => {
    it("returns the highest-version artifact of the given type", async () => {
      prisma.aiArtifact.findFirst.mockResolvedValue(makeRow({ version: 3 }));

      const artifact = await repo.findLatestByType("run-1", "Plan");

      expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
        where: { runId: "run-1", type: "Plan" },
        orderBy: { version: "desc" },
      });
      expect(artifact?.version).toBe(3);
    });

    it("returns null when no artifact of that type exists", async () => {
      prisma.aiArtifact.findFirst.mockResolvedValue(null);

      const artifact = await repo.findLatestByType("run-1", "Review");

      expect(artifact).toBeNull();
    });
  });
});
