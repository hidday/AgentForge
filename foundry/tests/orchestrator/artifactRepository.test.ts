import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: { summary: "s" },
    rawText: "{}",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function buildPrisma() {
  return {
    aiArtifact: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
  };
}

describe("ArtifactRepository.create", () => {
  it("persists all fields and maps the returned row", async () => {
    const prisma = buildPrisma();
    const row = makeRow();
    prisma.aiArtifact.create.mockResolvedValue(row);
    const repo = new ArtifactRepository(prisma as never);

    const result = await repo.create({
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { summary: "s" },
      rawText: "{}",
    });

    expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { summary: "s" },
        rawText: "{}",
      },
    });
    expect(result.id).toBe("artifact-1");
    expect(result.type).toBe("Plan");
  });
});

describe("ArtifactRepository.findByRunId", () => {
  it("queries by runId ordered by createdAt desc and maps every row", async () => {
    const prisma = buildPrisma();
    prisma.aiArtifact.findMany.mockResolvedValue([makeRow(), makeRow({ id: "artifact-2", version: 2 })]);
    const repo = new ArtifactRepository(prisma as never);

    const result = await repo.findByRunId("run-1");

    expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result).toHaveLength(2);
  });

  it("returns an empty array when the run has no artifacts", async () => {
    const prisma = buildPrisma();
    prisma.aiArtifact.findMany.mockResolvedValue([]);
    const repo = new ArtifactRepository(prisma as never);

    expect(await repo.findByRunId("run-1")).toEqual([]);
  });
});

describe("ArtifactRepository.findLatestByType", () => {
  it("queries for the highest version of the given type and maps it", async () => {
    const prisma = buildPrisma();
    prisma.aiArtifact.findFirst.mockResolvedValue(makeRow({ version: 3 }));
    const repo = new ArtifactRepository(prisma as never);

    const result = await repo.findLatestByType("run-1", "Plan");

    expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Plan" },
      orderBy: { version: "desc" },
    });
    expect(result?.version).toBe(3);
  });

  it("returns null when no artifact of that type exists for the run", async () => {
    const prisma = buildPrisma();
    prisma.aiArtifact.findFirst.mockResolvedValue(null);
    const repo = new ArtifactRepository(prisma as never);

    expect(await repo.findLatestByType("run-1", "Review")).toBeNull();
  });
});
