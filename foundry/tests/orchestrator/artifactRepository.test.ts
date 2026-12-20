import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function buildPrisma(overrides: {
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
  payloadJson: { steps: [] },
  rawText: "raw",
  createdAt: new Date("2026-01-01T00:00:00Z"),
};

describe("ArtifactRepository", () => {
  it("creates an artifact and maps the type through to the domain shape", async () => {
    const create = vi.fn().mockResolvedValue(baseRow);
    const repo = new ArtifactRepository(buildPrisma({ create }));

    const result = await repo.create({
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { steps: [] },
      rawText: "raw",
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { steps: [] },
        rawText: "raw",
      },
    });
    expect(result.type).toBe("Plan");
  });

  it("findByRunId orders by createdAt descending", async () => {
    const findMany = vi.fn().mockResolvedValue([baseRow]);
    const repo = new ArtifactRepository(buildPrisma({ findMany }));

    const result = await repo.findByRunId("run-1");

    expect(findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result).toHaveLength(1);
  });

  it("findLatestByType returns the mapped artifact when one exists", async () => {
    const findFirst = vi.fn().mockResolvedValue(baseRow);
    const repo = new ArtifactRepository(buildPrisma({ findFirst }));

    const result = await repo.findLatestByType("run-1", "Plan");

    expect(findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Plan" },
      orderBy: { version: "desc" },
    });
    expect(result?.id).toBe("art-1");
  });

  it("findLatestByType returns null when no artifact of that type exists", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const repo = new ArtifactRepository(buildPrisma({ findFirst }));

    const result = await repo.findLatestByType("run-1", "Plan");

    expect(result).toBeNull();
  });
});
