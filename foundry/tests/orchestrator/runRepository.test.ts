import { describe, it, expect, vi, beforeEach } from "vitest";
import { RunRepository } from "../../src/orchestrator/runRepository.js";
import { RunState } from "../../src/domain/runState.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: "Todo",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 0,
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-01T00:00:00Z"),
    ...overrides,
  };
}

describe("RunRepository", () => {
  let aiRun: {
    create: ReturnType<typeof vi.fn>;
    findMany: ReturnType<typeof vi.fn>;
    findUnique: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let repo: RunRepository;

  beforeEach(() => {
    aiRun = {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    repo = new RunRepository({ aiRun } as any);
  });

  it("create() passes defaulted fields and maps the row to a domain Run", async () => {
    aiRun.create.mockResolvedValue(makeRow());

    const result = await repo.create({
      linearIssueId: "LIN-1",
      repo: "test-repo",
      workingDirectory: "/tmp",
    });

    expect(aiRun.create).toHaveBeenCalledWith({
      data: {
        linearIssueId: "LIN-1",
        linearIssueIdentifier: null,
        linearIssueDescription: null,
        linearIssueTitle: null,
        linearIssueUrl: null,
        repo: "test-repo",
        workingDirectory: "/tmp",
        state: "Todo",
      },
    });
    expect(result.id).toBe("run-1");
    expect(result.state).toBe(RunState.Todo);
  });

  it("create() forwards optional linear issue metadata when provided", async () => {
    aiRun.create.mockResolvedValue(makeRow());

    await repo.create({
      linearIssueId: "LIN-1",
      linearIssueIdentifier: "ENG-1",
      linearIssueDescription: "desc",
      linearIssueTitle: "title",
      linearIssueUrl: "https://example.com",
      repo: "test-repo",
      workingDirectory: "/tmp",
    });

    expect(aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://example.com",
      }),
    });
  });

  it("findAll() with no filter passes where: undefined", async () => {
    aiRun.findMany.mockResolvedValue([]);
    await repo.findAll();
    expect(aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with a single state builds an equality filter", async () => {
    aiRun.findMany.mockResolvedValue([]);
    await repo.findAll("Todo");
    expect(aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with comma-separated states builds an `in` filter and trims whitespace", async () => {
    aiRun.findMany.mockResolvedValue([makeRow({ id: "a" }), makeRow({ id: "b", state: "Done" })]);
    const result = await repo.findAll("Todo, Done ,, Planning");
    expect(aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Todo", "Done", "Planning"] } },
      orderBy: { createdAt: "desc" },
    });
    expect(result).toHaveLength(2);
    expect(result[1].state).toBe(RunState.Done);
  });

  it("findAll() with only empty/whitespace segments falls back to no filter", async () => {
    aiRun.findMany.mockResolvedValue([]);
    await repo.findAll(" , ,");
    expect(aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("findById() returns the mapped Run when found", async () => {
    aiRun.findUnique.mockResolvedValue(makeRow({ id: "run-42" }));
    const result = await repo.findById("run-42");
    expect(aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-42" } });
    expect(result?.id).toBe("run-42");
  });

  it("findById() returns null when not found", async () => {
    aiRun.findUnique.mockResolvedValue(null);
    const result = await repo.findById("missing");
    expect(result).toBeNull();
  });

  it("findByIssueId() returns the most recent run for the issue", async () => {
    aiRun.findFirst.mockResolvedValue(makeRow());
    const result = await repo.findByIssueId("LIN-1");
    expect(aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.linearIssueId).toBe("LIN-1");
  });

  it("findByIssueId() returns null when no run exists for the issue", async () => {
    aiRun.findFirst.mockResolvedValue(null);
    expect(await repo.findByIssueId("missing")).toBeNull();
  });

  it("findActiveByIssueId() excludes terminal states Done and Failed", async () => {
    aiRun.findFirst.mockResolvedValue(makeRow({ state: "Implementing" }));
    const result = await repo.findActiveByIssueId("LIN-1");
    expect(aiRun.findFirst).toHaveBeenCalledWith({
      where: {
        linearIssueId: "LIN-1",
        state: { notIn: ["Done", "Failed"] },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.state).toBe(RunState.Implementing);
  });

  it("findActiveByIssueId() returns null when every run for the issue is terminal", async () => {
    aiRun.findFirst.mockResolvedValue(null);
    expect(await repo.findActiveByIssueId("LIN-1")).toBeNull();
  });

  it("updateState() persists the new state and returns the mapped Run", async () => {
    aiRun.update.mockResolvedValue(makeRow({ state: "Planning" }));
    const result = await repo.updateState("run-1", RunState.Planning);
    expect(aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: "Planning" },
    });
    expect(result.state).toBe(RunState.Planning);
  });

  it("findRunsNeedingLinearBackfill() filters on missing title or description", async () => {
    aiRun.findMany.mockResolvedValue([makeRow({ linearIssueTitle: null })]);
    const result = await repo.findRunsNeedingLinearBackfill();
    expect(aiRun.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }],
      },
    });
    expect(result).toHaveLength(1);
  });

  it("findRunsNeedingLinearBackfill() returns an empty array when nothing needs backfill", async () => {
    aiRun.findMany.mockResolvedValue([]);
    expect(await repo.findRunsNeedingLinearBackfill()).toEqual([]);
  });

  it("update() forwards arbitrary partial fields and returns the mapped Run", async () => {
    aiRun.update.mockResolvedValue(makeRow({ branchName: "ai/run-1", prNumber: 7 }));
    const result = await repo.update("run-1", { branchName: "ai/run-1", prNumber: 7 });
    expect(aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "ai/run-1", prNumber: 7 },
    });
    expect(result.branchName).toBe("ai/run-1");
    expect(result.prNumber).toBe(7);
  });
});
