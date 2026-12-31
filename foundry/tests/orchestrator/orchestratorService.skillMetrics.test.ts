import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, RunEventRecord, SkillDocument } from "../../src/domain/types.js";

// These two helpers (retrieveSkillsForPlanning / updateSkillMetrics) are
// private, but contain meaningful, independently-risky business logic
// (skill-relevance injection + success/failure utility bookkeeping) that is
// otherwise only reachable through long end-to-end flows (retryRun /
// transitionAndRecord into Done|Failed). Exercising them directly keeps the
// test focused on that logic without re-deriving the whole orchestration.

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: "Fix the login flow",
    linearIssueTitle: "Login bug",
    linearIssueUrl: null,
    repo: "acme/app",
    branchName: "ai/lin-1",
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeSkillDoc(overrides: Partial<SkillDocument> = {}): SkillDocument {
  return {
    id: "skill-1",
    repoSlug: "acme/app",
    name: "login-fix",
    description: "Handles login bugs",
    taskCategory: "auth",
    skillMarkdown: "# Login fix",
    utilityScore: 0.5,
    lastUsedAt: new Date(),
    ...overrides,
  };
}

function buildService(overrides: Record<string, unknown> = {}) {
  const eventRepo = {
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
  };
  const agentSkillRepo = {
    findTopKByRelevance: vi.fn().mockResolvedValue([]),
    incrementSuccess: vi.fn(),
    incrementFailure: vi.fn(),
    archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const deps = {
    runRepo: {},
    artifactRepo: {},
    eventRepo,
    linearClient: {},
    githubClient: {},
    gitService: {},
    repoRegistry: {},
    linearSync: {},
    githubSync: {},
    plannerAgent: {},
    planReviewerAgent: {},
    planReviserAgent: {},
    executorAgent: {},
    reviewerAgent: {},
    remediationAgent: {},
    agentSkillRepo,
    logger,
    ...overrides,
  };

  const svc = new OrchestratorService(deps as never);
  return { svc, eventRepo, agentSkillRepo, logger };
}

describe("OrchestratorService.retrieveSkillsForPlanning (private)", () => {
  it("returns an empty array and does nothing when agentSkillRepo is not configured", async () => {
    const { svc, eventRepo } = buildService({ agentSkillRepo: undefined });
    const run = makeRun();

    const result = await (svc as unknown as {
      retrieveSkillsForPlanning(run: Run): Promise<SkillDocument[]>;
    }).retrieveSkillsForPlanning(run);

    expect(result).toEqual([]);
    expect(eventRepo.create).not.toHaveBeenCalled();
  });

  it("queries using the issue title and description, and records a SKILL_INJECTION event when skills are found", async () => {
    const { svc, eventRepo, agentSkillRepo } = buildService();
    const found = [makeSkillDoc({ id: "skill-a" }), makeSkillDoc({ id: "skill-b" })];
    agentSkillRepo.findTopKByRelevance.mockResolvedValue(found);
    const run = makeRun();

    const result = await (svc as unknown as {
      retrieveSkillsForPlanning(run: Run): Promise<SkillDocument[]>;
    }).retrieveSkillsForPlanning(run);

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "acme/app",
      expect.stringContaining("Login bug"),
      expect.any(Number),
    );
    expect(result).toEqual(found);
    expect(eventRepo.create).toHaveBeenCalledWith({
      runId: "run-1",
      eventType: "SKILL_INJECTION",
      source: "orchestrator",
      payloadJson: { skillIds: ["skill-a", "skill-b"] },
    });
  });

  it("does not record a SKILL_INJECTION event when no skills are found", async () => {
    const { svc, eventRepo, agentSkillRepo } = buildService();
    agentSkillRepo.findTopKByRelevance.mockResolvedValue([]);

    await (svc as unknown as {
      retrieveSkillsForPlanning(run: Run): Promise<SkillDocument[]>;
    }).retrieveSkillsForPlanning(makeRun());

    expect(eventRepo.create).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.updateSkillMetrics (private)", () => {
  function injectionEvent(skillIds: string[]): RunEventRecord {
    return {
      id: "evt-1",
      runId: "run-1",
      eventType: "SKILL_INJECTION",
      source: "orchestrator",
      payloadJson: { skillIds },
      createdAt: new Date(),
    };
  }

  it("does nothing when agentSkillRepo is not configured", async () => {
    const { svc, eventRepo } = buildService({ agentSkillRepo: undefined });

    await (svc as unknown as {
      updateSkillMetrics(runId: string, success: boolean): Promise<void>;
    }).updateSkillMetrics("run-1", true);

    expect(eventRepo.findByRunId).not.toHaveBeenCalled();
  });

  it("does nothing when there were no SKILL_INJECTION events for the run", async () => {
    const { svc, agentSkillRepo } = buildService();

    await (svc as unknown as {
      updateSkillMetrics(runId: string, success: boolean): Promise<void>;
    }).updateSkillMetrics("run-1", true);

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
  });

  it("increments success and checks for low-utility archiving on success", async () => {
    const { svc, eventRepo, agentSkillRepo } = buildService();
    eventRepo.findByRunId.mockResolvedValue([injectionEvent(["skill-1"])]);
    const updated = makeSkillDoc({ id: "skill-1", utilityScore: 0.8 });
    agentSkillRepo.incrementSuccess.mockResolvedValue(updated);

    await (svc as unknown as {
      updateSkillMetrics(runId: string, success: boolean): Promise<void>;
    }).updateSkillMetrics("run-1", true);

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith(updated);
  });

  it("increments failure (not success) when the run did not succeed", async () => {
    const { svc, eventRepo, agentSkillRepo } = buildService();
    eventRepo.findByRunId.mockResolvedValue([injectionEvent(["skill-1"])]);
    agentSkillRepo.incrementFailure.mockResolvedValue(makeSkillDoc({ id: "skill-1" }));

    await (svc as unknown as {
      updateSkillMetrics(runId: string, success: boolean): Promise<void>;
    }).updateSkillMetrics("run-1", false);

    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("deduplicates skill IDs across multiple injection events", async () => {
    const { svc, eventRepo, agentSkillRepo } = buildService();
    eventRepo.findByRunId.mockResolvedValue([
      injectionEvent(["skill-1", "skill-2"]),
      injectionEvent(["skill-2", "skill-3"]),
    ]);
    agentSkillRepo.incrementSuccess.mockImplementation((id: string) =>
      Promise.resolve(makeSkillDoc({ id })),
    );

    await (svc as unknown as {
      updateSkillMetrics(runId: string, success: boolean): Promise<void>;
    }).updateSkillMetrics("run-1", true);

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(3);
    const calledIds = agentSkillRepo.incrementSuccess.mock.calls.map((c: unknown[]) => c[0]);
    expect(new Set(calledIds)).toEqual(new Set(["skill-1", "skill-2", "skill-3"]));
  });

  it("logs and continues when updating a skill's metrics throws", async () => {
    const { svc, eventRepo, agentSkillRepo, logger } = buildService();
    eventRepo.findByRunId.mockResolvedValue([injectionEvent(["skill-1", "skill-2"])]);
    agentSkillRepo.incrementSuccess.mockImplementation((id: string) => {
      if (id === "skill-1") return Promise.reject(new Error("db down"));
      return Promise.resolve(makeSkillDoc({ id }));
    });

    await (svc as unknown as {
      updateSkillMetrics(runId: string, success: boolean): Promise<void>;
    }).updateSkillMetrics("run-1", true);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-1" }),
      "Failed to update skill metric",
    );
    // The loop continues to the next skill despite the failure.
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-2");
  });
});
