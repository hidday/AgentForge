import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "PLAN",
    version: 1,
    payloadJson: { foo: "bar" },
    rawText: "raw",
    createdAt: new Date("2026-01-01"),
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

  it("create() writes the artifact row and maps the type back to the domain ArtifactType", async () => {
    prisma.aiArtifact.create.mockResolvedValue(makeRow());

    const artifact = await repo.create({
      runId: "run-1",
      type: "PLAN" as never,
      version: 1,
      payloadJson: { foo: "bar" },
      rawText: "raw",
    });

    expect(prisma.aiArtifact.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        type: "PLAN",
        version: 1,
        payloadJson: { foo: "bar" },
        rawText: "raw",
      },
    });
    expect(artifact.type).toBe("PLAN");
  });

  it("findByRunId() returns artifacts ordered newest first", async () => {
    prisma.aiArtifact.findMany.mockResolvedValue([makeRow({ id: "a2" }), makeRow({ id: "a1" })]);

    const artifacts = await repo.findByRunId("run-1");

    expect(prisma.aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(artifacts.map((a) => a.id)).toEqual(["a2", "a1"]);
  });

  it("findLatestByType() returns null when no artifact of that type exists", async () => {
    prisma.aiArtifact.findFirst.mockResolvedValue(null);

    const artifact = await repo.findLatestByType("run-1", "PLAN" as never);

    expect(prisma.aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "PLAN" },
      orderBy: { version: "desc" },
    });
    expect(artifact).toBeNull();
  });

  it("findLatestByType() maps the highest-version matching row", async () => {
    prisma.aiArtifact.findFirst.mockResolvedValue(makeRow({ version: 3 }));

    const artifact = await repo.findLatestByType("run-1", "PLAN" as never);

    expect(artifact?.version).toBe(3);
  });
});
