import { describe, it, expect, vi } from "vitest";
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
    latestArtifactVersion: 1,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

function buildPrisma() {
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

describe("RunRepository.create", () => {
  it("creates a run with state Todo and maps optional fields to null when omitted", async () => {
    const prisma = buildPrisma();
    const row = makeRow();
    prisma.aiRun.create.mockResolvedValue(row);
    const repo = new RunRepository(prisma as never);

    const result = await repo.create({
      linearIssueId: "LIN-1",
      repo: "test-repo",
      workingDirectory: "/tmp",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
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
    expect(result.state).toBe(RunState.Todo);
    expect(result.id).toBe("run-1");
  });

  it("passes through optional fields when provided", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.create.mockResolvedValue(
      makeRow({
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://example.com",
      }),
    );
    const repo = new RunRepository(prisma as never);

    await repo.create({
      linearIssueId: "LIN-1",
      linearIssueIdentifier: "ENG-1",
      linearIssueDescription: "desc",
      linearIssueTitle: "title",
      linearIssueUrl: "https://example.com",
      repo: "test-repo",
      workingDirectory: "/tmp",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://example.com",
      }),
    });
  });
});

describe("RunRepository.findAll", () => {
  it("queries without a where clause when no stateFilter is given", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([makeRow()]);
    const repo = new RunRepository(prisma as never);

    const result = await repo.findAll();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
    expect(result).toHaveLength(1);
  });

  it("filters by a single state", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as never);

    await repo.findAll("Todo");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("filters by multiple comma-separated states, trimming whitespace and dropping empties", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as never);

    await repo.findAll("Todo, Planning ,,Done");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Todo", "Planning", "Done"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("treats a stateFilter that is only whitespace/commas as no filter", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as never);

    await repo.findAll(" , ,");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("returns an empty array when no rows match", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as never);

    const result = await repo.findAll();
    expect(result).toEqual([]);
  });
});

describe("RunRepository.findById", () => {
  it("returns the mapped run when found", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findUnique.mockResolvedValue(makeRow());
    const repo = new RunRepository(prisma as never);

    const result = await repo.findById("run-1");

    expect(prisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-1" } });
    expect(result?.id).toBe("run-1");
  });

  it("returns null when not found", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findUnique.mockResolvedValue(null);
    const repo = new RunRepository(prisma as never);

    const result = await repo.findById("missing");
    expect(result).toBeNull();
  });
});

describe("RunRepository.findByIssueId", () => {
  it("returns the most recent run for the issue when found", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findFirst.mockResolvedValue(makeRow());
    const repo = new RunRepository(prisma as never);

    const result = await repo.findByIssueId("LIN-1");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.linearIssueId).toBe("LIN-1");
  });

  it("returns null when no run exists for the issue", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findFirst.mockResolvedValue(null);
    const repo = new RunRepository(prisma as never);

    expect(await repo.findByIssueId("LIN-missing")).toBeNull();
  });
});

describe("RunRepository.findActiveByIssueId", () => {
  it("excludes terminal states (Done, Failed) from the query", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findFirst.mockResolvedValue(makeRow({ state: "Planning" }));
    const repo = new RunRepository(prisma as never);

    const result = await repo.findActiveByIssueId("LIN-1");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: {
        linearIssueId: "LIN-1",
        state: { notIn: ["Done", "Failed"] },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.state).toBe(RunState.Planning);
  });

  it("returns null when there is no active run", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findFirst.mockResolvedValue(null);
    const repo = new RunRepository(prisma as never);

    expect(await repo.findActiveByIssueId("LIN-1")).toBeNull();
  });
});

describe("RunRepository.updateState", () => {
  it("updates the run's state and maps the returned row", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.update.mockResolvedValue(makeRow({ state: "Done" }));
    const repo = new RunRepository(prisma as never);

    const result = await repo.updateState("run-1", RunState.Done);

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: "Done" },
    });
    expect(result.state).toBe(RunState.Done);
  });
});

describe("RunRepository.findRunsNeedingLinearBackfill", () => {
  it("queries runs missing a title or description, and maps all results", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([
      makeRow({ linearIssueTitle: null }),
      makeRow({ id: "run-2", linearIssueDescription: null }),
    ]);
    const repo = new RunRepository(prisma as never);

    const result = await repo.findRunsNeedingLinearBackfill();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(result).toHaveLength(2);
  });

  it("returns an empty array when every run already has both fields", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as never);

    expect(await repo.findRunsNeedingLinearBackfill()).toEqual([]);
  });
});

describe("RunRepository.update", () => {
  it("passes partial data through to prisma and maps the returned row", async () => {
    const prisma = buildPrisma();
    prisma.aiRun.update.mockResolvedValue(makeRow({ branchName: "ai/run-1", prNumber: 5 }));
    const repo = new RunRepository(prisma as never);

    const result = await repo.update("run-1", { branchName: "ai/run-1", prNumber: 5 });

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "ai/run-1", prNumber: 5 },
    });
    expect(result.branchName).toBe("ai/run-1");
    expect(result.prNumber).toBe(5);
  });
});
