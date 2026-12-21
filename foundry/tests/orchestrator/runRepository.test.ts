import { describe, it, expect, vi } from "vitest";
import { RunRepository } from "../../src/orchestrator/runRepository.js";
import { RunState } from "../../src/domain/runState.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makePrisma(overrides: Record<string, ReturnType<typeof vi.fn>>) {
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
  linearIssueId: "issue-1",
  linearIssueIdentifier: "ENG-1",
  linearIssueDescription: "desc",
  linearIssueTitle: "title",
  linearIssueUrl: "https://linear.app/x",
  repo: "acme/widget",
  branchName: null,
  prNumber: null,
  state: "Todo",
  planVersion: 0,
  approvedPlanVersion: null,
  plannerRuntime: null,
  executorRuntime: null,
  reviewerRuntime: null,
  remediationRuntime: null,
  workingDirectory: "/tmp/run-1",
  latestArtifactVersion: 0,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  updatedAt: new Date("2026-01-01T00:00:00Z"),
};

describe("RunRepository", () => {
  describe("create", () => {
    it("creates a run in Todo state with optional fields defaulted to null", async () => {
      const create = vi.fn().mockResolvedValue(baseRow);
      const repo = new RunRepository(makePrisma({ create }));

      const result = await repo.create({
        linearIssueId: "issue-1",
        repo: "acme/widget",
        workingDirectory: "/tmp/run-1",
      });

      expect(create).toHaveBeenCalledWith({
        data: {
          linearIssueId: "issue-1",
          linearIssueIdentifier: null,
          linearIssueDescription: null,
          linearIssueTitle: null,
          linearIssueUrl: null,
          repo: "acme/widget",
          workingDirectory: "/tmp/run-1",
          state: "Todo",
        },
      });
      expect(result.state).toBe(RunState.Todo);
    });

    it("passes through optional fields when provided", async () => {
      const create = vi.fn().mockResolvedValue(baseRow);
      const repo = new RunRepository(makePrisma({ create }));

      await repo.create({
        linearIssueId: "issue-1",
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://linear.app/x",
        repo: "acme/widget",
        workingDirectory: "/tmp/run-1",
      });

      expect(create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          linearIssueIdentifier: "ENG-1",
          linearIssueDescription: "desc",
          linearIssueTitle: "title",
          linearIssueUrl: "https://linear.app/x",
        }),
      });
    });
  });

  describe("findAll", () => {
    it("queries without a filter when no stateFilter is given", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow]);
      const repo = new RunRepository(makePrisma({ findMany }));

      await repo.findAll();

      expect(findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { createdAt: "desc" },
      });
    });

    it("filters by a single state", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow]);
      const repo = new RunRepository(makePrisma({ findMany }));

      await repo.findAll("Todo");

      expect(findMany).toHaveBeenCalledWith({
        where: { state: "Todo" },
        orderBy: { createdAt: "desc" },
      });
    });

    it("filters by multiple comma-separated states", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow]);
      const repo = new RunRepository(makePrisma({ findMany }));

      await repo.findAll("Todo, Planning");

      expect(findMany).toHaveBeenCalledWith({
        where: { state: { in: ["Todo", "Planning"] } },
        orderBy: { createdAt: "desc" },
      });
    });

    it("treats an empty/blank stateFilter as no filter", async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const repo = new RunRepository(makePrisma({ findMany }));

      await repo.findAll("  ,  ");

      expect(findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { createdAt: "desc" },
      });
    });

    it("maps results to the domain shape", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow]);
      const repo = new RunRepository(makePrisma({ findMany }));

      const results = await repo.findAll();
      expect(results[0].state).toBe(RunState.Todo);
    });
  });

  describe("findById", () => {
    it("returns the mapped run when found", async () => {
      const findUnique = vi.fn().mockResolvedValue(baseRow);
      const repo = new RunRepository(makePrisma({ findUnique }));

      const result = await repo.findById("run-1");

      expect(findUnique).toHaveBeenCalledWith({ where: { id: "run-1" } });
      expect(result?.id).toBe("run-1");
    });

    it("returns null when not found", async () => {
      const findUnique = vi.fn().mockResolvedValue(null);
      const repo = new RunRepository(makePrisma({ findUnique }));

      expect(await repo.findById("missing")).toBeNull();
    });
  });

  describe("findByIssueId", () => {
    it("returns the most recent run for the issue", async () => {
      const findFirst = vi.fn().mockResolvedValue(baseRow);
      const repo = new RunRepository(makePrisma({ findFirst }));

      const result = await repo.findByIssueId("issue-1");

      expect(findFirst).toHaveBeenCalledWith({
        where: { linearIssueId: "issue-1" },
        orderBy: { createdAt: "desc" },
      });
      expect(result?.id).toBe("run-1");
    });

    it("returns null when there is no run for the issue", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const repo = new RunRepository(makePrisma({ findFirst }));

      expect(await repo.findByIssueId("missing-issue")).toBeNull();
    });
  });

  describe("findActiveByIssueId", () => {
    it("excludes terminal states (Done, Failed) from the query", async () => {
      const findFirst = vi.fn().mockResolvedValue(baseRow);
      const repo = new RunRepository(makePrisma({ findFirst }));

      await repo.findActiveByIssueId("issue-1");

      expect(findFirst).toHaveBeenCalledWith({
        where: {
          linearIssueId: "issue-1",
          state: { notIn: ["Done", "Failed"] },
        },
        orderBy: { createdAt: "desc" },
      });
    });

    it("returns null when there is no active run", async () => {
      const findFirst = vi.fn().mockResolvedValue(null);
      const repo = new RunRepository(makePrisma({ findFirst }));

      expect(await repo.findActiveByIssueId("issue-1")).toBeNull();
    });
  });

  describe("updateState", () => {
    it("updates the run's state and returns the mapped run", async () => {
      const update = vi.fn().mockResolvedValue({ ...baseRow, state: "Planning" });
      const repo = new RunRepository(makePrisma({ update }));

      const result = await repo.updateState("run-1", RunState.Planning);

      expect(update).toHaveBeenCalledWith({
        where: { id: "run-1" },
        data: { state: "Planning" },
      });
      expect(result.state).toBe(RunState.Planning);
    });
  });

  describe("findRunsNeedingLinearBackfill", () => {
    it("queries runs missing title or description", async () => {
      const findMany = vi.fn().mockResolvedValue([baseRow]);
      const repo = new RunRepository(makePrisma({ findMany }));

      const results = await repo.findRunsNeedingLinearBackfill();

      expect(findMany).toHaveBeenCalledWith({
        where: {
          OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }],
        },
      });
      expect(results).toHaveLength(1);
    });

    it("returns an empty array when nothing needs backfill", async () => {
      const findMany = vi.fn().mockResolvedValue([]);
      const repo = new RunRepository(makePrisma({ findMany }));

      expect(await repo.findRunsNeedingLinearBackfill()).toEqual([]);
    });
  });

  describe("update", () => {
    it("applies a partial update and returns the mapped run", async () => {
      const update = vi.fn().mockResolvedValue({ ...baseRow, branchName: "ai/run-1", prNumber: 7 });
      const repo = new RunRepository(makePrisma({ update }));

      const result = await repo.update("run-1", { branchName: "ai/run-1", prNumber: 7 });

      expect(update).toHaveBeenCalledWith({
        where: { id: "run-1" },
        data: { branchName: "ai/run-1", prNumber: 7 },
      });
      expect(result.branchName).toBe("ai/run-1");
      expect(result.prNumber).toBe(7);
    });
  });
});
