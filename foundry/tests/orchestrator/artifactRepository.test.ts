import { describe, it, expect, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: { summary: "a plan" },
    rawText: "raw plan text",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function makePrismaMock() {
  return {
    aiArtifact: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
  } as unknown as PrismaClient;
}

describe("ArtifactRepository", () => {
  describe("create", () => {
    it("creates an artifact and maps the row to the domain type", async () => {
      const prisma = makePrismaMock();
      const row = makeRow();
      (prisma.aiArtifact.create as ReturnType<typeof vi.fn>).mockResolvedValue(row);
      const repo = new ArtifactRepository(prisma);

      const result = await repo.create({
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { summary: "a plan" },
        rawText: "raw plan text",
      });

      expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
        data: {
          runId: "run-1",
          type: "Plan",
          version: 1,
          payloadJson: { summary: "a plan" },
          rawText: "raw plan text",
        },
      });
      expect(result).toEqual({
        id: "artifact-1",
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { summary: "a plan" },
        rawText: "raw plan text",
        createdAt: row.createdAt,
      });
    });
  });

  describe("findByRunId", () => {
    it("queries artifacts for the run ordered descending by creation time and maps them", async () => {
      const prisma = makePrismaMock();
      const rows = [
        makeRow({ id: "artifact-2", version: 2 }),
        makeRow({ id: "artifact-1", version: 1 }),
      ];
      (prisma.aiArtifact.findMany as ReturnType<typeof vi.fn>).mockResolvedValue(rows);
      const repo = new ArtifactRepository(prisma);

      const result = await repo.findByRunId("run-1");

      expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
        where: { runId: "run-1" },
        orderBy: { createdAt: "desc" },
      });
      expect(result.map((a) => a.id)).toEqual(["artifact-2", "artifact-1"]);
    });

    it("returns an empty array when the run has no artifacts", async () => {
      const prisma = makePrismaMock();
      (prisma.aiArtifact.findMany as ReturnType<typeof vi.fn>).mockResolvedValue([]);
      const repo = new ArtifactRepository(prisma);

      const result = await repo.findByRunId("run-without-artifacts");

      expect(result).toEqual([]);
    });
  });

  describe("findLatestByType", () => {
    it("queries for the highest-version artifact of the given type and maps it", async () => {
      const prisma = makePrismaMock();
      const row = makeRow({ version: 3 });
      (prisma.aiArtifact.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(row);
      const repo = new ArtifactRepository(prisma);

      const result = await repo.findLatestByType("run-1", "Plan");

      expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
        where: { runId: "run-1", type: "Plan" },
        orderBy: { version: "desc" },
      });
      expect(result?.version).toBe(3);
    });

    it("returns null when no artifact of that type exists", async () => {
      const prisma = makePrismaMock();
      (prisma.aiArtifact.findFirst as ReturnType<typeof vi.fn>).mockResolvedValue(null);
      const repo = new ArtifactRepository(prisma);

      const result = await repo.findLatestByType("run-1", "Review");

      expect(result).toBeNull();
    });
  });
});
