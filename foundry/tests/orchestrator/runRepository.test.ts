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
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePrisma(overrides: Record<string, unknown> = {}) {
  return {
    aiRun: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      ...overrides,
    },
  } as unknown as PrismaClient;
}

describe("RunRepository", () => {
  it("create() defaults optional linear fields to null and initial state to Todo", async () => {
    const row = makeRow();
    const prisma = makePrisma({ create: vi.fn().mockResolvedValue(row) });
    const repo = new RunRepository(prisma);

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
    expect(result.state).toBe("Todo");
  });

  it("findAll() with no filter passes where: undefined", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new RunRepository(prisma);

    await repo.findAll();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with a single state filters on an exact match", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new RunRepository(prisma);

    await repo.findAll("Todo");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with multiple comma-separated states filters with an `in` clause, trimming whitespace", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new RunRepository(prisma);

    await repo.findAll("Todo, Planning ,Implementing");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Todo", "Planning", "Implementing"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() ignores empty segments produced by trailing commas", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new RunRepository(prisma);

    await repo.findAll("Todo,,");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Todo" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findById() returns the mapped run when found", async () => {
    const prisma = makePrisma({ findUnique: vi.fn().mockResolvedValue(makeRow()) });
    const repo = new RunRepository(prisma);

    const result = await repo.findById("run-1");

    expect(prisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-1" } });
    expect(result?.id).toBe("run-1");
  });

  it("findById() returns null when not found", async () => {
    const prisma = makePrisma({ findUnique: vi.fn().mockResolvedValue(null) });
    const repo = new RunRepository(prisma);

    expect(await repo.findById("missing")).toBeNull();
  });

  it("findByIssueId() returns the most recent run for that issue, regardless of state", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(makeRow({ state: "Done" })) });
    const repo = new RunRepository(prisma);

    const result = await repo.findByIssueId("LIN-1");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1" },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.state).toBe(RunState.Done);
  });

  it("findByIssueId() returns null when the issue has no runs", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(null) });
    const repo = new RunRepository(prisma);

    expect(await repo.findByIssueId("LIN-none")).toBeNull();
  });

  it("findActiveByIssueId() excludes terminal states (Done, Failed) via notIn", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(makeRow({ state: "Implementing" })) });
    const repo = new RunRepository(prisma);

    const result = await repo.findActiveByIssueId("LIN-1");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1", state: { notIn: ["Done", "Failed"] } },
      orderBy: { createdAt: "desc" },
    });
    expect(result?.state).toBe(RunState.Implementing);
  });

  it("findActiveByIssueId() returns null when no active run exists for the issue", async () => {
    const prisma = makePrisma({ findFirst: vi.fn().mockResolvedValue(null) });
    const repo = new RunRepository(prisma);

    expect(await repo.findActiveByIssueId("LIN-done-only")).toBeNull();
  });

  it("updateState() writes the new state and returns the mapped run", async () => {
    const prisma = makePrisma({ update: vi.fn().mockResolvedValue(makeRow({ state: "Planning" })) });
    const repo = new RunRepository(prisma);

    const result = await repo.updateState("run-1", RunState.Planning);

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: "Planning" },
    });
    expect(result.state).toBe(RunState.Planning);
  });

  it("findRunsNeedingLinearBackfill() filters on missing title OR missing description", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([makeRow({ linearIssueTitle: null })]) });
    const repo = new RunRepository(prisma);

    const result = await repo.findRunsNeedingLinearBackfill();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(result).toHaveLength(1);
  });

  it("findRunsNeedingLinearBackfill() returns an empty array when nothing needs backfilling", async () => {
    const prisma = makePrisma({ findMany: vi.fn().mockResolvedValue([]) });
    const repo = new RunRepository(prisma);

    expect(await repo.findRunsNeedingLinearBackfill()).toEqual([]);
  });

  it("update() forwards partial data verbatim and returns the mapped run", async () => {
    const prisma = makePrisma({
      update: vi.fn().mockResolvedValue(makeRow({ branchName: "ai/run-1", prNumber: 42 })),
    });
    const repo = new RunRepository(prisma);

    const result = await repo.update("run-1", { branchName: "ai/run-1", prNumber: 42 });

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "ai/run-1", prNumber: 42 },
    });
    expect(result.branchName).toBe("ai/run-1");
    expect(result.prNumber).toBe(42);
  });
});
