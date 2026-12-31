import { describe, it, expect, vi } from "vitest";
import { RunRepository } from "../../src/orchestrator/runRepository.js";
import { RunState } from "../../src/domain/runState.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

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
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
    ...overrides,
  };
}

function makeFakePrisma() {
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
  it("creates a run with default Todo state and null optional fields", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.create.mockResolvedValue(makeRow());
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.create({
      linearIssueId: "LIN-1",
      repo: "test-repo",
      workingDirectory: "/tmp",
    });

    expect(fakePrisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueId: "LIN-1",
        state: "Todo",
        linearIssueIdentifier: null,
        linearIssueTitle: null,
      }),
    });
    expect(run.state).toBe(RunState.Todo);
    expect(run.id).toBe("run-1");
  });

  it("passes through optional fields when provided", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.create.mockResolvedValue(
      makeRow({ linearIssueIdentifier: "LIN-1", linearIssueTitle: "Title" }),
    );
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    await repo.create({
      linearIssueId: "LIN-1",
      linearIssueIdentifier: "LIN-1",
      linearIssueTitle: "Title",
      repo: "test-repo",
      workingDirectory: "/tmp",
    });

    expect(fakePrisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueIdentifier: "LIN-1",
        linearIssueTitle: "Title",
      }),
    });
  });
});

describe("RunRepository.findAll", () => {
  it("queries without a where clause when no stateFilter given", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([makeRow()]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const runs = await repo.findAll();

    expect(fakePrisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
    expect(runs).toHaveLength(1);
  });

  it("filters by a single state", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    await repo.findAll("Todo");

    expect(fakePrisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("filters by multiple comma-separated states, trimming whitespace", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    await repo.findAll("Todo, Planning , Done");

    expect(fakePrisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Todo", "Planning", "Done"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("treats an empty stateFilter string as no filter", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    await repo.findAll("");

    expect(fakePrisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("drops empty entries produced by trailing commas", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    await repo.findAll("Todo,,");

    expect(fakePrisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });
});

describe("RunRepository.findById", () => {
  it("returns the mapped run when found", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findUnique.mockResolvedValue(makeRow());
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.findById("run-1");

    expect(fakePrisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-1" } });
    expect(run?.id).toBe("run-1");
  });

  it("returns null when not found", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findUnique.mockResolvedValue(null);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.findById("missing");

    expect(run).toBeNull();
  });
});

describe("RunRepository.findByIssueId", () => {
  it("returns the most recent run for the issue", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findFirst.mockResolvedValue(makeRow());
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.findByIssueId("LIN-1");

    expect(fakePrisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(run?.linearIssueId).toBe("LIN-1");
  });

  it("returns null when no run exists for the issue", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findFirst.mockResolvedValue(null);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findByIssueId("missing")).toBeNull();
  });
});

describe("RunRepository.findActiveByIssueId", () => {
  it("excludes terminal states (Done, Failed) from the query", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findFirst.mockResolvedValue(makeRow({ state: "Implementing" }));
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.findActiveByIssueId("LIN-1");

    expect(fakePrisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: {
        linearIssueId: "LIN-1",
        state: { notIn: ["Done", "Failed"] },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(run?.state).toBe(RunState.Implementing);
  });

  it("returns null when there is no active run", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findFirst.mockResolvedValue(null);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findActiveByIssueId("LIN-1")).toBeNull();
  });
});

describe("RunRepository.updateState", () => {
  it("updates the run's state and returns the mapped domain run", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.update.mockResolvedValue(makeRow({ state: "Planning" }));
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.updateState("run-1", RunState.Planning);

    expect(fakePrisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: "Planning" },
    });
    expect(run.state).toBe(RunState.Planning);
  });
});

describe("RunRepository.findRunsNeedingLinearBackfill", () => {
  it("queries for runs missing a title or description", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([makeRow({ linearIssueTitle: null })]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const runs = await repo.findRunsNeedingLinearBackfill();

    expect(fakePrisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(runs).toHaveLength(1);
  });

  it("returns an empty array when nothing needs backfill", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    expect(await repo.findRunsNeedingLinearBackfill()).toEqual([]);
  });
});

describe("RunRepository.update", () => {
  it("passes partial data straight through to prisma and maps the result", async () => {
    const fakePrisma = makeFakePrisma();
    fakePrisma.aiRun.update.mockResolvedValue(makeRow({ branchName: "ai/lin-1", prNumber: 5 }));
    const repo = new RunRepository(fakePrisma as unknown as PrismaClient);

    const run = await repo.update("run-1", { branchName: "ai/lin-1", prNumber: 5 });

    expect(fakePrisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "ai/lin-1", prNumber: 5 },
    });
    expect(run.branchName).toBe("ai/lin-1");
    expect(run.prNumber).toBe(5);
  });
});
