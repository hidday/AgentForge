import { describe, it, expect, vi } from "vitest";
import { RunRepository } from "../../src/orchestrator/runRepository.js";
import { RunState } from "../../src/domain/runState.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function buildPrisma(overrides: Record<string, ReturnType<typeof vi.fn>>) {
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

const baseRow = {
  id: "run-1",
  linearIssueId: "LIN-1",
  linearIssueIdentifier: "ENG-1",
  linearIssueDescription: "desc",
  linearIssueTitle: "title",
  linearIssueUrl: "https://linear.app/issue/ENG-1",
  repo: "org/repo",
  branchName: null,
  prNumber: null,
  state: "Todo" as const,
  planVersion: 0,
  approvedPlanVersion: null,
  plannerRuntime: null,
  executorRuntime: null,
  reviewerRuntime: null,
  remediationRuntime: null,
  workingDirectory: "/work",
  latestArtifactVersion: 0,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

describe("RunRepository", () => {
  it("create defaults optional linear fields to null and sets initial state to Todo", async () => {
    const create = vi.fn().mockResolvedValue(baseRow);
    const repo = new RunRepository(buildPrisma({ create }));

    await repo.create({ linearIssueId: "LIN-1", repo: "org/repo", workingDirectory: "/work" });

    expect(create).toHaveBeenCalledWith({
      data: {
        linearIssueId: "LIN-1",
        linearIssueIdentifier: null,
        linearIssueDescription: null,
        linearIssueTitle: null,
        linearIssueUrl: null,
        repo: "org/repo",
        workingDirectory: "/work",
        state: "Todo",
      },
    });
  });

  it("findAll with no filter queries without a where clause", async () => {
    const findMany = vi.fn().mockResolvedValue([baseRow]);
    const repo = new RunRepository(buildPrisma({ findMany }));

    const result = await repo.findAll();

    expect(findMany).toHaveBeenCalledWith({ where: undefined, orderBy: { createdAt: "desc" } });
    expect(result[0].state).toBe(RunState.Todo);
  });

  it("findAll with a single state filters by exact state", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const repo = new RunRepository(buildPrisma({ findMany }));

    await repo.findAll("Todo");

    expect(findMany).toHaveBeenCalledWith({ where: { state: "Todo" }, orderBy: { createdAt: "desc" } });
  });

  it("findAll with multiple comma-separated states filters with an `in` clause, trimming whitespace", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const repo = new RunRepository(buildPrisma({ findMany }));

    await repo.findAll("Todo, Planning ,Done");

    expect(findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Todo", "Planning", "Done"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll with an empty/blank filter string behaves like no filter", async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const repo = new RunRepository(buildPrisma({ findMany }));

    await repo.findAll("  ,  ");

    expect(findMany).toHaveBeenCalledWith({ where: undefined, orderBy: { createdAt: "desc" } });
  });

  it("findById returns null when no row matches", async () => {
    const findUnique = vi.fn().mockResolvedValue(null);
    const repo = new RunRepository(buildPrisma({ findUnique }));

    expect(await repo.findById("missing")).toBeNull();
  });

  it("findById returns the mapped run when found", async () => {
    const findUnique = vi.fn().mockResolvedValue(baseRow);
    const repo = new RunRepository(buildPrisma({ findUnique }));

    const result = await repo.findById("run-1");
    expect(result?.id).toBe("run-1");
  });

  it("findByIssueId returns the most recent matching run", async () => {
    const findFirst = vi.fn().mockResolvedValue(baseRow);
    const repo = new RunRepository(buildPrisma({ findFirst }));

    await repo.findByIssueId("LIN-1");

    expect(findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findActiveByIssueId excludes terminal states (Done, Failed)", async () => {
    const findFirst = vi.fn().mockResolvedValue(baseRow);
    const repo = new RunRepository(buildPrisma({ findFirst }));

    await repo.findActiveByIssueId("LIN-1");

    expect(findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-1", state: { notIn: ["Done", "Failed"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("updateState persists the new state and maps the result", async () => {
    const update = vi.fn().mockResolvedValue({ ...baseRow, state: "Planning" });
    const repo = new RunRepository(buildPrisma({ update }));

    const result = await repo.updateState("run-1", RunState.Planning);

    expect(update).toHaveBeenCalledWith({ where: { id: "run-1" }, data: { state: "Planning" } });
    expect(result.state).toBe(RunState.Planning);
  });

  it("findRunsNeedingLinearBackfill queries runs missing title or description", async () => {
    const findMany = vi.fn().mockResolvedValue([baseRow]);
    const repo = new RunRepository(buildPrisma({ findMany }));

    const result = await repo.findRunsNeedingLinearBackfill();

    expect(findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(result).toHaveLength(1);
  });

  it("update passes through partial fields and maps the result", async () => {
    const update = vi.fn().mockResolvedValue({ ...baseRow, branchName: "feature/x", prNumber: 42 });
    const repo = new RunRepository(buildPrisma({ update }));

    const result = await repo.update("run-1", { branchName: "feature/x", prNumber: 42 });

    expect(update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "feature/x", prNumber: 42 },
    });
    expect(result.branchName).toBe("feature/x");
    expect(result.prNumber).toBe(42);
  });
});
