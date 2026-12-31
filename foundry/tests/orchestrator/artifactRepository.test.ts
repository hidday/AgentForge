import { describe, it, expect, vi } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: { foo: "bar" },
    rawText: "{}",
    createdAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makeFakePrisma() {
  return {
    aiArtifact: {
      create: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
  };
}

describe("ArtifactRepository.create", () => {
  it("creates an artifact and maps it to the domain shape", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiArtifact.create.mockResolvedValue(makeRow());
    const repo = new ArtifactRepository(fakePrisma as unknown as PrismaClient);

    const artifact = await repo.create({
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { foo: "bar" },
      rawText: "{}",
    });

    expect(fakePrisma.aiArtifact.create).toHaveBeenCalledWith({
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

describe("ArtifactRepository.findByRunId", () => {
  it("returns artifacts ordered by most recent first", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiArtifact.findMany.mockResolvedValue([makeRow(), makeRow({ id: "artifact-2" })]);
    const repo = new ArtifactRepository(fakePrisma as unknown as PrismaClient);

    const artifacts = await repo.findByRunId("run-1");

    expect(fakePrisma.aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(artifacts).toHaveLength(2);
    expect(artifacts[1].id).toBe("artifact-2");
  });

  it("returns an empty array when the run has no artifacts", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiArtifact.findMany.mockResolvedValue([]);
    const repo = new ArtifactRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findByRunId("run-1")).toEqual([]);
  });
});

describe("ArtifactRepository.findLatestByType", () => {
  it("returns the highest-version artifact of the given type", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiArtifact.findFirst.mockResolvedValue(makeRow({ version: 3 }));
    const repo = new ArtifactRepository(fakePrisma as unknown as PrismaClient);

    const artifact = await repo.findLatestByType("run-1", "Plan");

    expect(fakePrisma.aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Plan" },
      orderBy: { version: "desc" },
    });
    expect(artifact?.version).toBe(3);
  });

  it("returns null when no artifact of that type exists", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiArtifact.findFirst.mockResolvedValue(null);
    const repo = new ArtifactRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findLatestByType("run-1", "Review")).toBeNull();
  });
});
