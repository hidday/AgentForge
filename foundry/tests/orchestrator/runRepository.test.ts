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
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 0,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makePrisma() {
  return {
    aiRun: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  };
}

describe("RunRepository", () => {
  let prisma: ReturnType<typeof makePrisma>;
  let repo: RunRepository;

  beforeEach(() => {
    prisma = makePrisma();
    repo = new RunRepository(prisma as never);
  });

  it("create() persists optional fields as null when omitted and maps row state to RunState", async () => {
    prisma.aiRun.create.mockResolvedValue(makeRow());

    const run = await repo.create({
      linearIssueId: "LIN-1",
      repo: "test-repo",
      workingDirectory: "/tmp/work",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueIdentifier: null,
        linearIssueDescription: null,
        linearIssueTitle: null,
        linearIssueUrl: null,
        state: "Todo",
      }),
    });
    expect(run.state).toBe(RunState.Todo);
  });

  it("create() forwards provided optional fields instead of defaulting to null", async () => {
    prisma.aiRun.create.mockResolvedValue(makeRow({ linearIssueTitle: "Fix bug" }));

    await repo.create({
      linearIssueId: "LIN-1",
      linearIssueTitle: "Fix bug",
      repo: "test-repo",
      workingDirectory: "/tmp/work",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ linearIssueTitle: "Fix bug" }),
    });
  });

  it("findAll() with no filter queries without a where clause", async () => {
    prisma.aiRun.findMany.mockResolvedValue([makeRow()]);

    const runs = await repo.findAll();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
    expect(runs).toHaveLength(1);
  });

  it("findAll() with a single state filters by exact state", async () => {
    prisma.aiRun.findMany.mockResolvedValue([]);

    await repo.findAll("Planning");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Planning" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with multiple comma-separated states filters with `in`, trimming whitespace and empties", async () => {
    prisma.aiRun.findMany.mockResolvedValue([]);

    await repo.findAll("Planning, Executing,, Done");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Planning", "Executing", "Done"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with a filter string that is empty after trimming queries without a where clause", async () => {
    prisma.aiRun.findMany.mockResolvedValue([]);

    await repo.findAll(" , ");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("findById() returns null when no row is found instead of mapping", async () => {
    prisma.aiRun.findUnique.mockResolvedValue(null);

    const run = await repo.findById("missing");

    expect(run).toBeNull();
  });

  it("findById() maps a found row to the domain Run", async () => {
    prisma.aiRun.findUnique.mockResolvedValue(makeRow({ id: "run-42" }));

    const run = await repo.findById("run-42");

    expect(run?.id).toBe("run-42");
  });

  it("findByIssueId() returns the most recent run for the issue, or null", async () => {
    prisma.aiRun.findFirst.mockResolvedValue(null);
    expect(await repo.findByIssueId("LIN-9")).toBeNull();
    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-9" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findActiveByIssueId() excludes terminal states (Done, Failed)", async () => {
    prisma.aiRun.findFirst.mockResolvedValue(makeRow({ state: "Implementing" }));

    const run = await repo.findActiveByIssueId("LIN-1");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: {
        linearIssueId: "LIN-1",
        state: { notIn: [RunState.Done, RunState.Failed] },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(run?.state).toBe(RunState.Implementing);
  });

  it("updateState() writes the new state and returns the mapped run", async () => {
    prisma.aiRun.update.mockResolvedValue(makeRow({ state: "Done" }));

    const run = await repo.updateState("run-1", RunState.Done);

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: RunState.Done },
    });
    expect(run.state).toBe(RunState.Done);
  });

  it("findRunsNeedingLinearBackfill() queries for missing title OR description", async () => {
    prisma.aiRun.findMany.mockResolvedValue([makeRow(), makeRow({ id: "run-2" })]);

    const runs = await repo.findRunsNeedingLinearBackfill();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(runs).toHaveLength(2);
  });

  it("update() forwards only the provided partial fields", async () => {
    prisma.aiRun.update.mockResolvedValue(makeRow({ branchName: "ai/run-1" }));

    const run = await repo.update("run-1", { branchName: "ai/run-1" });

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "ai/run-1" },
    });
    expect(run.branchName).toBe("ai/run-1");
  });
});
