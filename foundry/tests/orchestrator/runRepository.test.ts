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
    repo: "acme/repo",
    branchName: null,
    prNumber: null,
    state: "Todo",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/repo",
    latestArtifactVersion: 1,
    createdAt: new Date("2025-01-01T00:00:00Z"),
    updatedAt: new Date("2025-01-01T00:00:00Z"),
    ...overrides,
  };
}

function makePrismaMock() {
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
  it("create() persists a new run defaulted to Todo state and maps it to the domain shape", async () => {
    const prisma = makePrismaMock();
    const row = makeRow();
    prisma.aiRun.create.mockResolvedValue(row);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.create({
      linearIssueId: "LIN-1",
      repo: "acme/repo",
      workingDirectory: "/repo",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueId: "LIN-1",
        repo: "acme/repo",
        workingDirectory: "/repo",
        state: "Todo",
        linearIssueIdentifier: null,
        linearIssueDescription: null,
        linearIssueTitle: null,
        linearIssueUrl: null,
      }),
    });
    expect(run.state).toBe(RunState.Todo);
    expect(run.id).toBe("run-1");
  });

  it("create() passes through optional linear fields when provided", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.create.mockResolvedValue(makeRow({ linearIssueIdentifier: "LIN-1" }));
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    await repo.create({
      linearIssueId: "LIN-1",
      linearIssueIdentifier: "LIN-1",
      linearIssueDescription: "desc",
      linearIssueTitle: "title",
      linearIssueUrl: "https://linear.app/LIN-1",
      repo: "acme/repo",
      workingDirectory: "/repo",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueIdentifier: "LIN-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://linear.app/LIN-1",
      }),
    });
  });

  it("findAll() with no filter queries without a state where-clause, newest first", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findMany.mockResolvedValue([makeRow()]);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const runs = await repo.findAll();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
    expect(runs).toHaveLength(1);
  });

  it("findAll() with a single state filters by exact state", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    await repo.findAll("Todo");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with multiple comma-separated states filters with an `in` clause, trimming whitespace", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    await repo.findAll("Todo, Planning ,  Implementing");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Todo", "Planning", "Implementing"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() ignores an all-blank filter string and queries unfiltered", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findMany.mockResolvedValue([]);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    await repo.findAll(" , , ");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("findById() returns the mapped run when found", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findUnique.mockResolvedValue(makeRow({ id: "run-42" }));
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.findById("run-42");

    expect(prisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-42" } });
    expect(run?.id).toBe("run-42");
  });

  it("findById() returns null when the run does not exist", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findUnique.mockResolvedValue(null);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.findById("missing");

    expect(run).toBeNull();
  });

  it("findByIssueId() returns the most recent run for that issue, or null", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findFirst.mockResolvedValue(null);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.findByIssueId("LIN-9");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-9" },
      orderBy: { createdAt: "desc" },
    });
    expect(run).toBeNull();
  });

  it("findActiveByIssueId() excludes terminal states (Done, Failed) from the query", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findFirst.mockResolvedValue(makeRow({ state: "Implementing" }));
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.findActiveByIssueId("LIN-9");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: {
        linearIssueId: "LIN-9",
        state: { notIn: ["Done", "Failed"] },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(run?.state).toBe(RunState.Implementing);
  });

  it("updateState() writes the new state and returns the mapped run", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.update.mockResolvedValue(makeRow({ state: "Done" }));
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.updateState("run-1", RunState.Done);

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: "Done" },
    });
    expect(run.state).toBe(RunState.Done);
  });

  it("findRunsNeedingLinearBackfill() queries runs missing a title or description snapshot", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.findMany.mockResolvedValue([makeRow({ linearIssueTitle: null })]);
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const runs = await repo.findRunsNeedingLinearBackfill();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(runs).toHaveLength(1);
  });

  it("update() writes only the provided partial fields and returns the mapped run", async () => {
    const prisma = makePrismaMock();
    prisma.aiRun.update.mockResolvedValue(makeRow({ prNumber: 7, branchName: "feature/x" }));
    const repo = new RunRepository(prisma as unknown as PrismaClient);

    const run = await repo.update("run-1", { prNumber: 7, branchName: "feature/x" });

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { prNumber: 7, branchName: "feature/x" },
    });
    expect(run.prNumber).toBe(7);
    expect(run.branchName).toBe("feature/x");
  });
});
