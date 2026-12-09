import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    aiArtifact: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
      ...overrides,
    },
  } as unknown as PrismaClient;
}

const row = {
  id: "artifact-1",
  runId: "run-1",
  type: "Plan",
  version: 1,
  payloadJson: { summary: "test" },
  rawText: "{}",
  createdAt: new Date("2025-01-01T00:00:00Z"),
};

describe("ArtifactRepository", () => {
  it("create() passes the correct data to prisma and returns the domain-shaped artifact", async () => {
    const prisma = makePrisma({ create: vi.fn().mockResolvedValue(row) });
    const repo = new ArtifactRepository(prisma);

    const result = await repo.create({
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { summary: "test" },
      rawText: "{}",
    });

    expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { summary: "test" },
        rawText: "{}",
      },
    });
    expect(result).toEqual({ ...row, type: "Plan", payloadJson: { summary: "test" } });
  });

  it("findByRunId() orders by createdAt desc and maps all rows to domain", async () => {
    const rows = [row, { ...row, id: "artifact-2", version: 2 }];
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue(rows) });
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findByRunId("run-1");

    expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result).toHaveLength(2);
    expect(result[1].id).toBe("artifact-2");
  });

  it("findByRunId() returns an empty array when there are no artifacts", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findByRunId("run-missing");

    expect(result).toEqual([]);
  });

  it("findLatestByType() returns the mapped artifact when found", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(row) });
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findLatestByType("run-1", "Plan");

    expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Plan" },
      orderBy: { version: "desc" },
    });
    expect(result?.id).toBe("artifact-1");
  });

  it("findLatestByType() returns null when no artifact of that type exists", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(null) });
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findLatestByType("run-1", "Review");

    expect(result).toBeNull();
  });
});
