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
    state: RunState.AddressingReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: "codex",
    remediationRuntime: null,
    workingDirectory: "/tmp/worktree",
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
    score: 0.6,
    scoreRationale: "Needs work",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "review-1",
    summary: "Please fix the null check",
    findings: [
      {
        id: "f1",
        severity: "blocker",
        type: "bug",
        file: "src/a.ts",
        title: "Null deref",
        details: "Fix it",
      },
    ],
    overallVerdict: "changes_requested",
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
    getRepoByName: vi.fn().mockReturnValue({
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
    getDefaultRepo: vi.fn(),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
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
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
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
    eventRepo,
    linearClient,
    gitService,
    githubSync,
    remediationAgent,
  };
}

function makeRemediationResult(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    executionReport: makeExecutionReport({ executionVersion: 2, score: 0.95 }),
    resolution: [
      {
        findingId: "f1",
        status: "accepted",
        action: "Added the null check",
        rationale: "Prevents the crash",
      },
    ],
    ...overrides,
  };
}

function wireArtifacts(
  artifactRepo: ReturnType<typeof buildDeps>["artifactRepo"],
  review: Review,
  executionReport: ExecutionReport,
) {
  artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
    if (type === "Review")
      return Promise.resolve(makeArtifact({ type: "Review", payloadJson: review }));
    if (type === "ExecutionReport")
      return Promise.resolve(
        makeArtifact({ type: "ExecutionReport", payloadJson: executionReport }),
      );
    return Promise.resolve(null);
  });
}

describe("OrchestratorService.runRemediation", () => {
  describe("policy validation", () => {
    it("rejects with PolicyViolationError when run is not in AddressingReview state", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AIReview }));
      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());

      await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
    });

    it("rejects when the review verdict is not changes_requested", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
      wireArtifacts(artifactRepo, makeReview({ overallVerdict: "approved" }), makeExecutionReport());

      await expect(svc.runRemediation("run-1")).rejects.toThrow(/changes_requested/);
    });

    it("rejects when there are no review findings", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
      wireArtifacts(artifactRepo, makeReview({ findings: [] }), makeExecutionReport());

      await expect(svc.runRemediation("run-1")).rejects.toThrow(/findings/);
    });
  });

  describe("git operations", () => {
    it("asserts the branch and commits+pushes when the run has a branchName", async () => {
      const { deps, runRepo, artifactRepo, gitService, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ branchName: "ai/run-1", workingDirectory: "/tmp/worktree" });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      remediationAgent.run.mockResolvedValue(makeRemediationResult());
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runRemediation("run-1");

      expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
      expect(gitService.commitAndPush).toHaveBeenCalledWith(
        "/tmp/worktree",
        "ai/run-1",
        "[AI] Remediation: address review findings",
      );
    });

    it("skips branch assertion and commit when the run has no branchName", async () => {
      const { deps, runRepo, artifactRepo, gitService, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ branchName: null });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      remediationAgent.run.mockResolvedValue(makeRemediationResult());
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runRemediation("run-1");

      expect(gitService.assertBranch).not.toHaveBeenCalled();
      expect(gitService.commitAndPush).not.toHaveBeenCalled();
    });
  });

  describe("happy path", () => {
    it("runs the remediation agent, records state, posts comments, and marks ready", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, linearClient, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      const aiReviewRun = makeRun({ state: RunState.AIReview });
      const readyRun = makeRun({ state: RunState.ReadyForHumanReview });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(aiReviewRun) // REMEDIATION_FINISHED
        .mockResolvedValueOnce(readyRun); // REVIEW_APPROVED
      runRepo.update.mockResolvedValue(run);

      const review = makeReview();
      const executionReport = makeExecutionReport();
      wireArtifacts(artifactRepo, review, executionReport);

      const remediation = makeRemediationResult();
      remediationAgent.run.mockResolvedValue(remediation);

      const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(readyRun);

      const result = await svc.runRemediation("run-1");

      expect(remediationAgent.run).toHaveBeenCalledWith(
        review,
        executionReport,
        run.workingDirectory,
        "run-1",
      );

      expect(runRepo.update).toHaveBeenCalledWith("run-1", { remediationRuntime: "claude-code" });

      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain("REMEDIATION_FINISHED");
      expect(eventTypes).toContain("REVIEW_APPROVED");

      // Execution-report comment posted before the remediation-summary comment.
      const comments = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.map(
        (c: unknown[]) => c[1] as string,
      );
      const execIdx = comments.findIndex((c) => c.includes("Execution Report"));
      const remediationIdx = comments.findIndex((c) => c.includes("Remediation Summary"));
      expect(execIdx).toBeGreaterThanOrEqual(0);
      expect(remediationIdx).toBeGreaterThan(execIdx);
      expect(comments[remediationIdx]).toContain("Added the null check");

      expect(markReadySpy).toHaveBeenCalledWith("run-1");
      expect(result.state).toBe(RunState.ReadyForHumanReview);
    });
  });

  describe("GitHub PR sync", () => {
    it("posts the execution-report update and remediation resolutions when the run has a PR", async () => {
      const { deps, runRepo, artifactRepo, githubSync, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ prNumber: 42, repo: "my-repo" });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue({ ...run, state: RunState.AIReview });
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      const remediation = makeRemediationResult();
      remediationAgent.run.mockResolvedValue(remediation);
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      const commentMap = { f1: 101 };
      await svc.runRemediation("run-1", commentMap);

      expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith(
        "my-repo",
        42,
        remediation.executionReport,
      );
      expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith(
        "my-repo",
        42,
        remediation.resolution,
        commentMap,
      );
    });

    it("skips GitHub PR sync when the run has no PR number", async () => {
      const { deps, runRepo, artifactRepo, githubSync, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ prNumber: null });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue({ ...run, state: RunState.AIReview });
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      remediationAgent.run.mockResolvedValue(makeRemediationResult());
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runRemediation("run-1");

      expect(githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
      expect(githubSync.postRemediationResolutions).not.toHaveBeenCalled();
    });

    it("defaults commentMap to an empty object when not provided", async () => {
      const { deps, runRepo, artifactRepo, githubSync, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ prNumber: 5 });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue({ ...run, state: RunState.AIReview });
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      const remediation = makeRemediationResult();
      remediationAgent.run.mockResolvedValue(remediation);
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runRemediation("run-1");

      expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith(
        "test-repo",
        5,
        remediation.resolution,
        {},
      );
    });
  });

  describe("execution-report comment formatting edge cases", () => {
    it("renders an empty files list, a non-empty notes section, and every check icon variant", async () => {
      const { deps, runRepo, artifactRepo, linearClient, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue({ ...run, state: RunState.AIReview });
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      const remediation = makeRemediationResult({
        executionReport: makeExecutionReport({
          executionVersion: 2,
          filesChanged: [],
          notes: ["Follow-up needed on caching"],
          checks: {
            lint: { status: "fail", details: "2 errors" },
            typecheck: { status: "skip", details: "not run" },
            tests: { status: "pass", details: "all green" },
          },
        }),
      });
      remediationAgent.run.mockResolvedValue(remediation);
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runRemediation("run-1");

      const comments = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.map(
        (c: unknown[]) => c[1] as string,
      );
      const execComment = comments.find((c) => c.includes("Execution Report"));
      expect(execComment).toBeDefined();

      // No "Files changed" section at all when there are none.
      expect(execComment).not.toContain("Files changed");
      // Notes section rendered.
      expect(execComment).toContain("### Notes");
      expect(execComment).toContain("Follow-up needed on caching");
      // All three check-icon variants rendered.
      expect(execComment).toContain(":x:");
      expect(execComment).toContain(":heavy_minus_sign:");
      expect(execComment).toContain(":white_check_mark:");
    });

    it("collapses the files-changed list inside <details> when there are more than 8 files", async () => {
      const { deps, runRepo, artifactRepo, linearClient, remediationAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue({ ...run, state: RunState.AIReview });
      runRepo.update.mockResolvedValue(run);

      wireArtifacts(artifactRepo, makeReview(), makeExecutionReport());
      const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
      const remediation = makeRemediationResult({
        executionReport: makeExecutionReport({ executionVersion: 2, filesChanged: manyFiles }),
      });
      remediationAgent.run.mockResolvedValue(remediation);
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runRemediation("run-1");

      const comments = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.map(
        (c: unknown[]) => c[1] as string,
      );
      const execComment = comments.find((c) => c.includes("Execution Report"));
      expect(execComment).toBeDefined();
      expect(execComment).toContain("<details>");
      expect(execComment).toContain("Files changed (9)");
      expect(execComment).toContain("src/file8.ts");
    });
  });
});
