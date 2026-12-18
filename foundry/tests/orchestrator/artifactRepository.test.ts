import { describe, it, expect, vi, beforeEach } from "vitest";
import { ArtifactRepository } from "../../src/orchestrator/artifactRepository.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: { foo: "bar" },
    rawText: "raw",
    createdAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("ArtifactRepository", () => {
  let aiArtifact: {
    create: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
  };
  let repo: ArtifactRepository;

  beforeEach(() => {
    aiArtifact = { create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    repo = new ArtifactRepository({ aiArtifact } as any);
  });

  it("create() persists the given fields and maps the result", async () => {
    aiArtifact.create.mockResolvedValue(makeRow());
    const result = await repo.create({
      runId: "run-1",
      type: "Plan",
      version: 1,
      payloadJson: { foo: "bar" },
      rawText: "raw",
    });
    expect(aiArtifact.create).toHaveBeenCalledWith({
      data: {
        runId: "run-1",
        type: "Plan",
        version: 1,
        payloadJson: { foo: "bar" },
        rawText: "raw",
      },
    });
    expect(result.id).toBe("artifact-1");
    expect(result.type).toBe("Plan");
  });

  it("findByRunId() orders newest-first and maps every row", async () => {
    aiArtifact.findMany.mockResolvedValue([
      makeRow({ id: "a2", version: 2 }),
      makeRow({ id: "a1", version: 1 }),
    ]);
    const result = await repo.findByRunId("run-1");
    expect(aiArtifact.findMany).toHaveBeenCalledWith({
      where: { runId: "run-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result.map((r) => r.id)).toEqual(["a2", "a1"]);
  });

  it("findByRunId() returns an empty array when the run has no artifacts", async () => {
    aiArtifact.findMany.mockResolvedValue([]);
    expect(await repo.findByRunId("run-missing")).toEqual([]);
  });

  it("findLatestByType() returns the highest-version artifact of that type", async () => {
    aiArtifact.findFirst.mockResolvedValue(makeRow({ type: "Review", version: 3 }));
    const result = await repo.findLatestByType("run-1", "Review");
    expect(aiArtifact.findFirst).toHaveBeenCalledWith({
      where: { runId: "run-1", type: "Review" },
      orderBy: { version: "desc" },
    });
    expect(result?.version).toBe(3);
  });

  it("findLatestByType() returns null when no artifact of that type exists", async () => {
    aiArtifact.findFirst.mockResolvedValue(null);
    expect(await repo.findLatestByType("run-1", "Review")).toBeNull();
  });
});
