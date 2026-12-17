import { describe, it, expect, vi, beforeEach } from "vitest";
import { RunRepository } from "../../src/orchestrator/runRepository.js";
import { RunState } from "../../src/domain/runState.js";

function makeRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: "https://linear.app/x",
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: null,
    state: "Todo",
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 1,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-02T00:00:00.000Z"),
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
  let prisma: ReturnType<typeof makePrismaMock>;
  let repo: RunRepository;

  beforeEach(() => {
    prisma = makePrismaMock();
    repo = new RunRepository(prisma as never);
  });

  describe("create", () => {
    it("creates a run with Todo state and maps the resulting row to a domain Run", async () => {
      const row = makeRow({ state: "Todo" });
      prisma.aiRun.create.mockResolvedValue(row);

      const result = await repo.create({
        linearIssueId: "LIN-1",
        linearIssueIdentifier: "LIN-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://linear.app/x",
        repo: "test-repo",
        workingDirectory: "/tmp/run-1",
      });

      expect(prisma.aiRun.create).toHaveBeenCalledWith({
        data: {
          linearIssueId: "LIN-1",
          linearIssueIdentifier: "LIN-1",
          linearIssueDescription: "desc",
          linearIssueTitle: "title",
          linearIssueUrl: "https://linear.app/x",
          repo: "test-repo",
          workingDirectory: "/tmp/run-1",
          state: "Todo",
        },
      });
      expect(result.state).toBe(RunState.Todo);
      expect(result.id).toBe("run-1");
      expect(result.createdAt).toEqual(new Date("2026-01-01T00:00:00.000Z"));
    });

    it("defaults optional linear fields to null when omitted", async () => {
      const row = makeRow();
      prisma.aiRun.create.mockResolvedValue(row);

      await repo.create({
        linearIssueId: "LIN-2",
        repo: "test-repo",
        workingDirectory: "/tmp/run-2",
      });

      expect(prisma.aiRun.create).toHaveBeenCalledWith({
        data: {
          linearIssueId: "LIN-2",
          linearIssueIdentifier: null,
          linearIssueDescription: null,
          linearIssueTitle: null,
          linearIssueUrl: null,
          repo: "test-repo",
          workingDirectory: "/tmp/run-2",
          state: "Todo",
        },
      });
    });
  });

  describe("findAll", () => {
    it("queries with no where clause when no stateFilter is given", async () => {
      prisma.aiRun.findMany.mockResolvedValue([makeRow()]);

      const result = await repo.findAll();

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { createdAt: "desc" },
      });
      expect(result).toHaveLength(1);
      expect(result[0].state).toBe(RunState.Todo);
    });

    it("queries with a single state when stateFilter has one value", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      await repo.findAll("Todo");

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: { state: "Todo" },
        orderBy: { createdAt: "desc" },
      });
    });

    it("queries with an 'in' clause when stateFilter has multiple comma-separated values", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      await repo.findAll("Todo, Planning ,AIReview");

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: { state: { in: ["Todo", "Planning", "AIReview"] } },
        orderBy: { createdAt: "desc" },
      });
    });

    it("queries with no where clause when stateFilter is empty/whitespace only", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      await repo.findAll(",, ,");

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { createdAt: "desc" },
      });
    });

    it("maps every returned row to a domain Run", async () => {
      prisma.aiRun.findMany.mockResolvedValue([makeRow({ id: "a" }), makeRow({ id: "b" })]);

      const result = await repo.findAll();

      expect(result.map((r) => r.id)).toEqual(["a", "b"]);
    });
  });

  describe("findById", () => {
    it("returns the mapped run when found", async () => {
      prisma.aiRun.findUnique.mockResolvedValue(makeRow({ id: "run-42" }));

      const result = await repo.findById("run-42");

      expect(prisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-42" } });
      expect(result).not.toBeNull();
      expect(result!.id).toBe("run-42");
    });

    it("returns null when not found", async () => {
      prisma.aiRun.findUnique.mockResolvedValue(null);

      const result = await repo.findById("missing");

      expect(result).toBeNull();
    });
  });

  describe("findByIssueId", () => {
    it("returns the most recent mapped run when found", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(makeRow({ linearIssueId: "LIN-9" }));

      const result = await repo.findByIssueId("LIN-9");

      expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
        where: { linearIssueId: "LIN-9" },
        orderBy: { createdAt: "desc" },
      });
      expect(result!.linearIssueId).toBe("LIN-9");
    });

    it("returns null when no run exists for the issue", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(null);

      const result = await repo.findByIssueId("LIN-missing");

      expect(result).toBeNull();
    });
  });

  describe("findActiveByIssueId", () => {
    it("excludes terminal states and returns the mapped run when found", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(makeRow({ state: "Implementing" }));

      const result = await repo.findActiveByIssueId("LIN-1");

      expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
        where: {
          linearIssueId: "LIN-1",
          state: { notIn: ["Done", "Failed"] },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(result!.state).toBe(RunState.Implementing);
    });

    it("returns null when there is no active run for the issue", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(null);

      const result = await repo.findActiveByIssueId("LIN-1");

      expect(result).toBeNull();
    });
  });

  describe("updateState", () => {
    it("updates the run's state and returns the mapped result", async () => {
      prisma.aiRun.update.mockResolvedValue(makeRow({ state: "AIReview" }));

      const result = await repo.updateState("run-1", RunState.AIReview);

      expect(prisma.aiRun.update).toHaveBeenCalledWith({
        where: { id: "run-1" },
        data: { state: "AIReview" },
      });
      expect(result.state).toBe(RunState.AIReview);
    });
  });

  describe("findRunsNeedingLinearBackfill", () => {
    it("queries for runs missing title or description and maps results", async () => {
      prisma.aiRun.findMany.mockResolvedValue([makeRow({ id: "needs-backfill" })]);

      const result = await repo.findRunsNeedingLinearBackfill();

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: {
          OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }],
        },
      });
      expect(result).toHaveLength(1);
      expect(result[0].id).toBe("needs-backfill");
    });

    it("returns an empty array when nothing needs backfilling", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      const result = await repo.findRunsNeedingLinearBackfill();

      expect(result).toEqual([]);
    });
  });

  describe("update", () => {
    it("passes through partial data and returns the mapped result", async () => {
      prisma.aiRun.update.mockResolvedValue(makeRow({ prNumber: 7, branchName: "ai/run-1-v2" }));

      const result = await repo.update("run-1", { prNumber: 7, branchName: "ai/run-1-v2" });

      expect(prisma.aiRun.update).toHaveBeenCalledWith({
        where: { id: "run-1" },
        data: { prNumber: 7, branchName: "ai/run-1-v2" },
      });
      expect(result.prNumber).toBe(7);
      expect(result.branchName).toBe("ai/run-1-v2");
    });
  });
});
