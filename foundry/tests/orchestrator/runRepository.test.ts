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
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-02"),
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

  describe("create", () => {
    it("creates a run with state Todo and nulls for optional fields", async () => {
      prisma.aiRun.create.mockResolvedValue(makeRow());

      const run = await repo.create({
        linearIssueId: "LIN-1",
        repo: "test-repo",
        workingDirectory: "/tmp",
      });

      expect(prisma.aiRun.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          linearIssueId: "LIN-1",
          linearIssueIdentifier: null,
          linearIssueDescription: null,
          linearIssueTitle: null,
          linearIssueUrl: null,
          repo: "test-repo",
          workingDirectory: "/tmp",
          state: "Todo",
        }),
      });
      expect(run.state).toBe(RunState.Todo);
    });

    it("passes through optional Linear metadata when provided", async () => {
      prisma.aiRun.create.mockResolvedValue(makeRow());

      await repo.create({
        linearIssueId: "LIN-1",
        linearIssueIdentifier: "ENG-42",
        linearIssueDescription: "a description",
        linearIssueTitle: "a title",
        linearIssueUrl: "https://linear.app/y",
        repo: "test-repo",
        workingDirectory: "/tmp",
      });

      expect(prisma.aiRun.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          linearIssueIdentifier: "ENG-42",
          linearIssueDescription: "a description",
          linearIssueTitle: "a title",
          linearIssueUrl: "https://linear.app/y",
        }),
      });
    });
  });

  describe("findAll", () => {
    it("queries without a state filter when none is given", async () => {
      prisma.aiRun.findMany.mockResolvedValue([makeRow()]);

      const runs = await repo.findAll();

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { createdAt: "desc" },
      });
      expect(runs).toHaveLength(1);
    });

    it("filters by a single state", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      await repo.findAll("Done");

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: { state: "Done" },
        orderBy: { createdAt: "desc" },
      });
    });

    it("filters by multiple comma-separated states, trimming whitespace", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      await repo.findAll("Done, Failed , Planning");

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: { state: { in: ["Done", "Failed", "Planning"] } },
        orderBy: { createdAt: "desc" },
      });
    });

    it("treats an empty/blank filter string as no filter", async () => {
      prisma.aiRun.findMany.mockResolvedValue([]);

      await repo.findAll("  ,  ");

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: undefined,
        orderBy: { createdAt: "desc" },
      });
    });
  });

  describe("findById", () => {
    it("returns the mapped run when found", async () => {
      prisma.aiRun.findUnique.mockResolvedValue(makeRow({ id: "run-2" }));

      const run = await repo.findById("run-2");

      expect(prisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "run-2" } });
      expect(run?.id).toBe("run-2");
    });

    it("returns null when not found", async () => {
      prisma.aiRun.findUnique.mockResolvedValue(null);

      const run = await repo.findById("missing");

      expect(run).toBeNull();
    });
  });

  describe("findByIssueId", () => {
    it("returns the most recent run for the issue", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(makeRow());

      const run = await repo.findByIssueId("LIN-1");

      expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
        where: { linearIssueId: "LIN-1" },
        orderBy: { createdAt: "desc" },
      });
      expect(run).not.toBeNull();
    });

    it("returns null when no run exists for the issue", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(null);

      const run = await repo.findByIssueId("LIN-unknown");

      expect(run).toBeNull();
    });
  });

  describe("findActiveByIssueId", () => {
    it("excludes terminal states (Done, Failed) from the query", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(makeRow({ state: "Planning" }));

      const run = await repo.findActiveByIssueId("LIN-1");

      expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
        where: {
          linearIssueId: "LIN-1",
          state: { notIn: ["Done", "Failed"] },
        },
        orderBy: { createdAt: "desc" },
      });
      expect(run?.state).toBe(RunState.Planning);
    });

    it("returns null when there is no active run", async () => {
      prisma.aiRun.findFirst.mockResolvedValue(null);

      const run = await repo.findActiveByIssueId("LIN-1");

      expect(run).toBeNull();
    });
  });

  describe("updateState", () => {
    it("updates the run's state and returns the mapped run", async () => {
      prisma.aiRun.update.mockResolvedValue(makeRow({ state: "Implementing" }));

      const run = await repo.updateState("run-1", RunState.Implementing);

      expect(prisma.aiRun.update).toHaveBeenCalledWith({
        where: { id: "run-1" },
        data: { state: "Implementing" },
      });
      expect(run.state).toBe(RunState.Implementing);
    });
  });

  describe("findRunsNeedingLinearBackfill", () => {
    it("queries runs missing title or description", async () => {
      prisma.aiRun.findMany.mockResolvedValue([makeRow({ linearIssueTitle: null })]);

      const runs = await repo.findRunsNeedingLinearBackfill();

      expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
        where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
      });
      expect(runs).toHaveLength(1);
    });
  });

  describe("update", () => {
    it("updates the given fields and returns the mapped run", async () => {
      prisma.aiRun.update.mockResolvedValue(makeRow({ branchName: "ai/branch", prNumber: 3 }));

      const run = await repo.update("run-1", { branchName: "ai/branch", prNumber: 3 });

      expect(prisma.aiRun.update).toHaveBeenCalledWith({
        where: { id: "run-1" },
        data: { branchName: "ai/branch", prNumber: 3 },
      });
      expect(run.branchName).toBe("ai/branch");
      expect(run.prNumber).toBe(3);
    });
  });
});
