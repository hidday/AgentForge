import { describe, it, expect, vi } from "vitest";
import { RunRepository } from "../../src/orchestrator/runRepository.js";
import { RunState } from "../../src/domain/runState.js";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

function makeRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: "https://linear.app/x",
    repo: "org/repo",
    branchName: "main",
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
    createdAt: new Date("2024-01-01T00:00:00Z"),
    updatedAt: new Date("2024-01-02T00:00:00Z"),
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
  } as unknown as PrismaClient;
}

describe("RunRepository", () => {
  it("create() forwards optional fields as null when omitted and maps the row to a domain Run", async () => {
    const prisma = makePrisma();
    const row = makeRow();
    (prisma.aiRun.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(row);
    const repo = new RunRepository(prisma);

    const result = await repo.create({
      linearIssueId: "LIN-1",
      repo: "org/repo",
      workingDirectory: "/tmp/work",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueId: "LIN-1",
        linearIssueIdentifier: null,
        linearIssueDescription: null,
        linearIssueTitle: null,
        linearIssueUrl: null,
        state: "Todo",
      }),
    });
    expect(result.id).toBe("run-1");
    expect(result.state).toBe(RunState.Todo);
  });

  it("create() passes through provided optional fields instead of nulling them", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.create as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(makeRow());
    const repo = new RunRepository(prisma);

    await repo.create({
      linearIssueId: "LIN-1",
      linearIssueIdentifier: "ENG-1",
      linearIssueDescription: "desc",
      linearIssueTitle: "title",
      linearIssueUrl: "https://linear.app/x",
      repo: "org/repo",
      workingDirectory: "/tmp/work",
    });

    expect(prisma.aiRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: "desc",
        linearIssueTitle: "title",
        linearIssueUrl: "https://linear.app/x",
      }),
    });
  });

  it("findAll() with no filter omits the where clause and orders by createdAt desc", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([makeRow()]);
    const repo = new RunRepository(prisma);

    const result = await repo.findAll();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
    expect(result).toHaveLength(1);
    expect(result[0].state).toBe(RunState.Todo);
  });

  it("findAll() with a single state builds an equality filter", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new RunRepository(prisma);

    await repo.findAll("Planning");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: "Planning" },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with multiple comma-separated states builds an `in` filter and trims whitespace", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new RunRepository(prisma);

    await repo.findAll("Planning, Implementing ,, Done");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { state: { in: ["Planning", "Implementing", "Done"] } },
      orderBy: { createdAt: "desc" },
    });
  });

  it("findAll() with an empty/whitespace-only filter string leaves the where clause undefined", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    const repo = new RunRepository(prisma);

    await repo.findAll("  ,  ,");

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: undefined,
      orderBy: { createdAt: "desc" },
    });
  });

  it("findById() returns null when the run does not exist", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findUnique as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const repo = new RunRepository(prisma);

    const result = await repo.findById("missing");

    expect(prisma.aiRun.findUnique).toHaveBeenCalledWith({ where: { id: "missing" } });
    expect(result).toBeNull();
  });

  it("findById() maps a found row to a domain Run", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findUnique as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(makeRow());
    const repo = new RunRepository(prisma);

    const result = await repo.findById("run-1");

    expect(result?.id).toBe("run-1");
  });

  it("findByIssueId() returns null when no run matches, and maps when one does", async () => {
    const prisma = makePrisma();
    const findFirst = prisma.aiRun.findFirst as unknown as ReturnType<typeof vi.fn>;
    findFirst.mockResolvedValueOnce(null);
    const repo = new RunRepository(prisma);

    expect(await repo.findByIssueId("LIN-9")).toBeNull();
    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: { linearIssueId: "LIN-9" },
      orderBy: { createdAt: "desc" },
    });

    findFirst.mockResolvedValueOnce(makeRow());
    const found = await repo.findByIssueId("LIN-1");
    expect(found?.id).toBe("run-1");
  });

  it("findActiveByIssueId() excludes terminal states (Done, Failed) from the query and returns null when none match", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const repo = new RunRepository(prisma);

    const result = await repo.findActiveByIssueId("LIN-1");

    expect(prisma.aiRun.findFirst).toHaveBeenCalledWith({
      where: {
        linearIssueId: "LIN-1",
        state: { notIn: ["Done", "Failed"] },
      },
      orderBy: { createdAt: "desc" },
    });
    expect(result).toBeNull();
  });

  it("findActiveByIssueId() maps the row to a domain Run when an active run is found", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findFirst as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeRow({ state: "Implementing" }),
    );
    const repo = new RunRepository(prisma);

    const result = await repo.findActiveByIssueId("LIN-1");

    expect(result?.state).toBe(RunState.Implementing);
  });

  it("updateState() writes the new state and returns the mapped run", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.update as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeRow({ state: "Implementing" }),
    );
    const repo = new RunRepository(prisma);

    const result = await repo.updateState("run-1", RunState.Implementing);

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { state: RunState.Implementing },
    });
    expect(result.state).toBe(RunState.Implementing);
  });

  it("findRunsNeedingLinearBackfill() queries for missing title OR description", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.findMany as unknown as ReturnType<typeof vi.fn>).mockResolvedValue([
      makeRow({ linearIssueTitle: null }),
    ]);
    const repo = new RunRepository(prisma);

    const result = await repo.findRunsNeedingLinearBackfill();

    expect(prisma.aiRun.findMany).toHaveBeenCalledWith({
      where: { OR: [{ linearIssueTitle: null }, { linearIssueDescription: null }] },
    });
    expect(result).toHaveLength(1);
  });

  it("update() forwards only the provided partial fields as data", async () => {
    const prisma = makePrisma();
    (prisma.aiRun.update as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      makeRow({ branchName: "feature/x" }),
    );
    const repo = new RunRepository(prisma);

    const result = await repo.update("run-1", { branchName: "feature/x" });

    expect(prisma.aiRun.update).toHaveBeenCalledWith({
      where: { id: "run-1" },
      data: { branchName: "feature/x" },
    });
    expect(result.branchName).toBe("feature/x");
  });
});
