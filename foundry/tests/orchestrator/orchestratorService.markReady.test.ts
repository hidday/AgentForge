import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.AIReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: "codex",
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "clean" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks solid",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "review-1",
    summary: "Looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Review",
    version: 1,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function buildDeps(overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn(),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn(),
    update: vi.fn(),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn(),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-new" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn(),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn() };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn(),
    getDefaultRepo: vi.fn(),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn(),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const dashboardEmitter = {
    emitStateChanged: vi.fn(),
    emitArtifactCreated: vi.fn(),
    emitRunCreated: vi.fn(),
    emitQuestionsAnswered: vi.fn(),
  };

  return {
    deps: {
      runRepo,
      artifactRepo,
      eventRepo,
      linearClient,
      githubClient,
      gitService,
      repoRegistry,
      linearSync,
      githubSync,
      plannerAgent,
      planReviewerAgent,
      planReviserAgent,
      executorAgent,
      reviewerAgent,
      remediationAgent,
      logger,
      dashboardEmitter,
      ...overrides,
    },
    runRepo,
    artifactRepo,
    linearClient,
    logger,
  };
}

function wireArtifacts(
  artifactRepo: ReturnType<typeof buildDeps>["artifactRepo"],
  review: Review | null,
  executionReport: ExecutionReport | null,
) {
  artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
    if (type === "Review")
      return Promise.resolve(
        review ? makeArtifact({ type: "Review", payloadJson: review }) : null,
      );
    if (type === "ExecutionReport")
      return Promise.resolve(
        executionReport
          ? makeArtifact({ type: "ExecutionReport", payloadJson: executionReport })
          : null,
      );
    return Promise.resolve(null);
  });
}

describe("OrchestratorService.markReady", () => {
  describe("policy validation", () => {
    it("rejects with PolicyViolationError when the run has no PR", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ prNumber: null }));
      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());

      await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
      await expect(svc.markReady("run-1")).rejects.toThrow(/existing PR/);
    });

    it("rejects when there is no execution report", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun());
      wireArtifacts(artifactRepo, makeReview(), null);

      await expect(svc.markReady("run-1")).rejects.toThrow(/execution report/);
    });

    it("rejects when any check failed", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun());
      wireArtifacts(
        artifactRepo,
        makeReview(),
        makeExecutionReport({
          checks: {
            lint: { status: "pass", details: "clean" },
            typecheck: { status: "fail", details: "boom" },
            tests: { status: "pass", details: "clean" },
          },
        }),
      );

      await expect(svc.markReady("run-1")).rejects.toThrow(/failing checks/);
    });

    it("rejects when there is no review", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun());
      wireArtifacts(artifactRepo, null, makeExecutionReport());

      await expect(svc.markReady("run-1")).rejects.toThrow(/without a review/);
    });

    it("rejects when the review verdict is not approved", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun());
      wireArtifacts(
        artifactRepo,
        makeReview({ overallVerdict: "changes_requested" }),
        makeExecutionReport(),
      );

      await expect(svc.markReady("run-1")).rejects.toThrow(/must be "approved"/);
    });

    it("rejects when there are unresolved blocker findings", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun());
      wireArtifacts(
        artifactRepo,
        makeReview({
          findings: [
            {
              id: "f1",
              severity: "blocker",
              type: "bug",
              file: "src/a.ts",
              title: "Unresolved blocker",
              details: "Still broken",
            },
          ],
        }),
        makeExecutionReport(),
      );

      await expect(svc.markReady("run-1")).rejects.toThrow(/unresolved blocker/);
    });
  });

  describe("happy path", () => {
    it("posts the completion comment and returns the run unchanged", async () => {
      const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());

      const result = await svc.markReady("run-1");

      expect(linearClient.postComment).toHaveBeenCalledWith(
        "LIN-1",
        expect.stringContaining("Ready for Human Review"),
      );
      // markReady does not itself transition state -- it only asserts and comments.
      expect(result).toBe(run);
      expect(runRepo.updateState).not.toHaveBeenCalled();
    });

    it("succeeds even when findings include non-blocker severities", async () => {
      const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      wireArtifacts(
        artifactRepo,
        makeReview({
          findings: [
            {
              id: "f1",
              severity: "nit",
              type: "style",
              file: "src/a.ts",
              title: "Minor nit",
              details: "Consider renaming",
            },
          ],
        }),
        makeExecutionReport(),
      );

      await svc.markReady("run-1");

      expect(linearClient.postComment).toHaveBeenCalledTimes(1);
    });
  });
});
