import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: { steps: [] },
    rawText: "raw",
    createdAt: new Date("2024-01-01T00:00:00Z"),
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
  } as unknown as PrismaClient;
}

describe("ArtifactRepository", () => {
  it("create() forwards all fields and maps the result to a domain Artifact", async () => {
    const prisma = makePrisma();
    (prisma.aiArtifact.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(makeRow());
    const repo = new ArtifactRepository(prisma);

    const result = await repo.create({
      runId: "run-1",
      type: "Plan" as never,
      version: 1,
      payloadJson: { steps: [] },
      rawText: "raw",
    });

    expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ runId: "run-1", type: "Plan", version: 1, rawText: "raw" }),
    });
    expect(result.id).toBe("artifact-1");
    expect(result.type).toBe("Plan");
  });

  it("findByRunId() orders results by createdAt desc and maps every row", async () => {
    const prisma = makePrisma();
    (prisma.aiArtifact.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      makeRow({ id: "a1" }),
      makeRow({ id: "a2" }),
    ]);
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findByRunId("run-1");

    expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result.map((a) => a.id)).toEqual(["a1", "a2"]);
  });

  it("findByRunId() returns an empty array when there are no artifacts for the run", async () => {
    const prisma = makePrisma();
    (prisma.aiArtifact.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new ArtifactRepository(prisma);

    expect(await repo.findByRunId("run-1")).toEqual([]);
  });

  it("findLatestByType() returns null when no artifact of that type exists", async () => {
    const prisma = makePrisma();
    (prisma.aiArtifact.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findLatestByType("run-1", "Plan" as never);

    expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Plan" },
      orderBy: { version: "desc" },
    });
    expect(result).toBeNull();
  });

  it("findLatestByType() returns the mapped artifact when one is found", async () => {
    const prisma = makePrisma();
    (prisma.aiArtifact.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeRow({ version: 3 }),
    );
    const repo = new ArtifactRepository(prisma);

    const result = await repo.findLatestByType("run-1", "Plan" as never);

    expect(result?.version).toBe(3);
  });
});
