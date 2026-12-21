import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(overrides: {
  create?: ReturnType<typeof vi.fn>;
  findMany?: ReturnType<typeof vi.fn>;
  findFirst?: ReturnType<typeof vi.fn>;
}) {
  return {
    aiArtifact: {
      create: overrides.create ?? vi.fn(),
      findMany: overrides.findMany ?? vi.fn(),
      findFirst: overrides.findFirst ?? vi.fn(),
    },
  } as unknown as PrismaClient;
}

const baseRow = {
  id: "art-1",
  runId: "run-1",
  type: "Plan",
  version: 1,
  payloadJson: { summary: "hi" },
  rawText: "raw",
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("ArtifactRepository", () => {
  describe("create", () => {
    it("creates an artifact and maps the type to the domain shape", async () => {
      const create = vi.fn().mockResolvedValue(baseRow);
      const repo = new ArtifactRepository(makePrisma({ create }));

      const result = await repo.create({
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { summary: "hi" },
        rawText: "raw",
      });

      expect(create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: { summary: "hi" },
          rawText: "raw",
        },
      });
      expect(result).toEqual(baseRow);
    });
  });

  describe("findByRunId", () => {
    it("returns artifacts for a run ordered newest first", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow]);
      const repo = new ArtifactRepository(makePrisma({ findMany }));

      const results = await repo.findByRunId("run-1");

      expect(findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "desc" },
      });
      expect(results).toEqual([baseRow]);
    });

    it("returns an empty array when the run has no artifacts", async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const repo = new ArtifactRepository(makePrisma({ findMany }));

      expect(await repo.findByRunId("run-empty")).toEqual([]);
    });
  });

  describe("findLatestByType", () => {
    it("returns the highest-version artifact of a given type", async () => {
      const findFirst = vi.fn().mockResolvedValue(baseRow);
      const repo = new ArtifactRepository(makePrisma({ findFirst }));

      const result = await repo.findLatestByType("run-1", "Plan");

      expect(findFirst).toHaveBeenCalledWith({
        where: { runId: "run-1", type: "Plan" },
        orderBy: { version: "desc" },
      });
      expect(result).toEqual(baseRow);
    });

    it("returns null when no artifact of that type exists", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const repo = new ArtifactRepository(makePrisma({ findFirst }));

      const result = await repo.findLatestByType("run-1", "Review");

      expect(result).toBeNull();
    });
  });
});
