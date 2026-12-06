import { describe, it, expect, vi, afterEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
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
    executorRuntime: "claude-code",
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/worktree",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(): Plan {
  return {
    planVersion: 1,
    summary: "Test plan",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
  };
}

function makeExecutionReport(): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Done.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Solid.",
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Reviewed.",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function asArtifact(type: string, version: number, payloadJson: unknown): Artifact {
  return {
    id: `artifact-${type}-${version}`,
    runId: "run-1",
    type: type as Artifact["type"],
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt: new Date(),
  };
}

function buildDeps() {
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
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-new" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test",
      description: "Test",
      branchName: "ai/run-1",
      labels: [],
      priority: 0,
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff content"),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(null),
    getDefaultRepo: vi.fn().mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 10,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    }),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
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
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    githubSync,
    reviewerAgent,
  };
}

const SENTINEL_REMEDIATION_RESULT = makeRun({ state: RunState.AIReview });
const SENTINEL_MARK_READY_RESULT = makeRun({ state: RunState.ReadyForHumanReview });

describe("OrchestratorService.runReview", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("changes_requested + findings: posts findings to GitHub, transitions to AddressingReview, posts a Linear comment, and hands off to runRemediation with the comment map", async () => {
    const { deps, runRepo, artifactRepo, linearClient, githubClient, githubSync, reviewerAgent } =
      buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runRemediationSpy = vi
      .spyOn(svc, "runRemediation")
      .mockResolvedValue(SENTINEL_REMEDIATION_RESULT);

    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
      return Promise.resolve(null);
    });

    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        {
          id: "f1",
          severity: "important",
          type: "bug",
          file: "src/foo.ts",
          title: "Bug",
          details: "Fix this",
        },
      ],
    });
    reviewerAgent.run.mockResolvedValue(review);
    runRepo.update.mockResolvedValue(makeRun({ reviewerRuntime: "codex" }));
    const addressingReviewRun = makeRun({ state: RunState.AddressingReview });
    runRepo.updateState.mockResolvedValue(addressingReviewRun);

    const commentMap = new Map([["f1", 123]]);
    githubSync.postReviewFindings.mockResolvedValue(commentMap);

    const result = await svc.runReview("run-1");

    expect(githubClient.getPRDiff).toHaveBeenCalledWith("test-repo", 42);
    expect(reviewerAgent.run).toHaveBeenCalledWith(
      makePlan(),
      makeExecutionReport(),
      "diff content",
      expect.anything(),
      "run-1",
    );
    expect(runRepo.update).toHaveBeenCalledWith("run-1", { reviewerRuntime: "codex" });

    expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      review.findings,
      "changes_requested",
    );

    expect(runRepo.updateState).toHaveBeenCalledWith("run-1", RunState.AddressingReview);

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("AI Code Review");
    expect(comment).toContain("Changes Requested");

    expect(runRemediationSpy).toHaveBeenCalledWith("run-1", { f1: 123 });
    expect(result).toBe(SENTINEL_REMEDIATION_RESULT);
  });

  it("changes_requested with no findings: does not post to GitHub, still hands off to runRemediation with an empty comment map", async () => {
    const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const runRemediationSpy = vi
      .spyOn(svc, "runRemediation")
      .mockResolvedValue(SENTINEL_REMEDIATION_RESULT);

    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue(
      makeReview({ overallVerdict: "changes_requested", findings: [] }),
    );
    runRepo.update.mockResolvedValue(makeRun());
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));

    await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(runRemediationSpy).toHaveBeenCalledWith("run-1", {});
  });

  it("approved verdict: transitions to ReadyForHumanReview, calls markReady, and returns the transitioned run (not markReady's return value)", async () => {
    const { deps, runRepo, artifactRepo, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(SENTINEL_MARK_READY_RESULT);
    const runRemediationSpy = vi.spyOn(svc, "runRemediation");

    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved" }));
    runRepo.update.mockResolvedValue(makeRun());
    const readyForHumanRun = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.updateState.mockResolvedValue(readyForHumanRun);

    const result = await svc.runReview("run-1");

    expect(runRemediationSpy).not.toHaveBeenCalled();
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
    // markReady's return value is intentionally discarded by runReview.
    expect(result).toBe(readyForHumanRun);
    expect(result).not.toBe(SENTINEL_MARK_READY_RESULT);
  });

  it("propagates a PolicyViolationError from assertCanReview (e.g. wrong state) without calling the reviewer agent", async () => {
    const { deps, runRepo, artifactRepo, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "ExecutionReport"
        ? Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()))
        : Promise.resolve(null),
    );

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(reviewerAgent.run).not.toHaveBeenCalled();
  });

  it("propagates a PolicyViolationError when there is no completed ExecutionReport", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
  });
});
