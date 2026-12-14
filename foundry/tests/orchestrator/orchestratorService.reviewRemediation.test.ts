import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run } from "../../src/domain/types.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/lin-1",
    prNumber: 42,
    state: RunState.AIReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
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
    summary: "Implemented X",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "solid",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Needs a fix",
    findings: [{ id: "f1", severity: "important", type: "bug", file: "src/a.ts", title: "off by one", details: "..." }],
    overallVerdict: "changes_requested",
    ...overrides,
  };
}

function buildDeps() {
  const runRepo = { findActiveByIssueId: vi.fn(), findById: vi.fn(), findAll: vi.fn(), create: vi.fn(), findByIssueId: vi.fn(), update: vi.fn(), updateState: vi.fn() };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }), findByRunId: vi.fn(), findLatestByType: vi.fn().mockResolvedValue(null) };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = { getIssue: vi.fn().mockResolvedValue({ id: "LIN-1", title: "T", description: "D", branchName: "ai/lin-1", labels: [], priority: 1 }), postComment: vi.fn().mockResolvedValue(undefined), getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }) };
  const githubClient = { getDefaultBranch: vi.fn().mockResolvedValue("main"), getPRDiff: vi.fn().mockResolvedValue("diff --git a/src/a.ts b/src/a.ts") };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue({ name: "test-repo", defaultBranch: "main", allowedPaths: ["src/"], protectedPaths: [], constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] } }),
    getDefaultRepo: vi.fn(),
  };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map([["f1", 123]])),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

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
      plannerAgent: { run: vi.fn() },
      planReviewerAgent: { run: vi.fn() },
      planReviserAgent: { run: vi.fn() },
      executorAgent: { run: vi.fn() },
      reviewerAgent,
      remediationAgent,
      logger,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    gitService,
    githubSync,
    reviewerAgent,
    remediationAgent,
    logger,
  };
}

describe("OrchestratorService.runReview", () => {
  it("rejects via the policy engine when the run is not in AIReview", async () => {
    const { deps, runRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("on changes_requested: posts PR review findings, transitions to AddressingReview, and hands off to runRemediation", async () => {
    const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "ExecutionReport" ? Promise.resolve({ payloadJson: makeExecutionReport() }) : Promise.resolve(null),
    );
    reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "changes_requested" }));
    runRepo.update.mockResolvedValue(makeRun({ reviewerRuntime: "codex" }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
    const svc = new OrchestratorService(deps as never);
    const remediatedRun = makeRun({ state: RunState.ReadyForHumanReview });
    const runRemediationSpy = vi.spyOn(svc, "runRemediation").mockResolvedValue(remediatedRun);

    const result = await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.arrayContaining([expect.objectContaining({ id: "f1" })]),
      "changes_requested",
    );
    expect(runRemediationSpy).toHaveBeenCalledWith("run-1", { f1: 123 });
    expect(result).toBe(remediatedRun);
  });

  it("on approved: transitions to ReadyForHumanReview and marks the run ready, without posting PR findings", async () => {
    const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "ExecutionReport" ? Promise.resolve({ payloadJson: makeExecutionReport() }) : Promise.resolve(null),
    );
    reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved", findings: [] }));
    runRepo.update.mockResolvedValue(makeRun({ reviewerRuntime: "codex" }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    const result = await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

});

describe("OrchestratorService.runRemediation", () => {
  it("rejects via the policy engine when there is no review artifact", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("commits the remediation, posts the updated report and resolutions, and marks the run ready", async () => {
    const { deps, runRepo, artifactRepo, linearClient, gitService, githubSync, remediationAgent } = buildDeps();
    const run = makeRun({ state: RunState.AddressingReview });
    runRepo.findById.mockResolvedValue(run);
    const executionReport = makeExecutionReport({ executionVersion: 1, score: 0.7 });
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: makeReview() });
      if (type === "ExecutionReport") return Promise.resolve({ payloadJson: executionReport });
      return Promise.resolve(null);
    });
    const newExecutionReport = makeExecutionReport({ executionVersion: 2, score: 0.95 });
    remediationAgent.run.mockResolvedValue({
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed it", rationale: "was indeed off by one" }],
      executionReport: newExecutionReport,
      reviewId: "rev-1",
      readyForHumanReview: true,
    });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AddressingReview, remediationRuntime: "claude-code" }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.AIReview }))
      .mockResolvedValueOnce(makeRun({ state: RunState.ReadyForHumanReview }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    const result = await svc.runRemediation("run-1", { f1: 123 });

    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/lin-1",
      expect.stringContaining("Remediation"),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Execution Report (v2)"));
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Remediation Summary"));
    expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith("test-repo", 42, newExecutionReport);
    expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.arrayContaining([expect.objectContaining({ findingId: "f1" })]),
      { f1: 123 },
    );
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("does not try to push a commit or sync to GitHub when the run has no branch or PR", async () => {
    const { deps, runRepo, artifactRepo, gitService, githubSync, remediationAgent } = buildDeps();
    const run = makeRun({ state: RunState.AddressingReview, branchName: null, prNumber: null });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: makeReview() });
      if (type === "ExecutionReport") return Promise.resolve({ payloadJson: makeExecutionReport() });
      return Promise.resolve(null);
    });
    remediationAgent.run.mockResolvedValue({
      resolution: [],
      executionReport: makeExecutionReport({ executionVersion: 2 }),
      reviewId: "rev-1",
      readyForHumanReview: true,
    });
    runRepo.update.mockResolvedValue(makeRun({ branchName: null, prNumber: null, state: RunState.AddressingReview }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ branchName: null, prNumber: null, state: RunState.AIReview }))
      .mockResolvedValueOnce(makeRun({ branchName: null, prNumber: null, state: RunState.ReadyForHumanReview }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ branchName: null, prNumber: null }));

    await svc.runRemediation("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
    expect(githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.markReady", () => {
  it("posts the completion comment once policy confirms the run is ready", async () => {
    const { deps, runRepo, artifactRepo, linearClient, logger } = buildDeps();
    const run = makeRun();
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: makeReview({ overallVerdict: "approved", findings: [] }) });
      if (type === "ExecutionReport") return Promise.resolve({ payloadJson: makeExecutionReport() });
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.markReady("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Ready for Human Review"));
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ runId: "run-1" }), "Run marked as ready for human review");
    expect(result).toBe(run);
  });

  it("rejects via the policy engine when the latest review still requests changes", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: makeReview({ overallVerdict: "changes_requested" }) });
      if (type === "ExecutionReport") return Promise.resolve({ payloadJson: makeExecutionReport() });
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
    expect(linearClient.postComment).not.toHaveBeenCalled();
  });

  it("rejects via the policy engine when a check has failed", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") return Promise.resolve({ payloadJson: makeReview({ overallVerdict: "approved", findings: [] }) });
      if (type === "ExecutionReport") {
        return Promise.resolve({
          payloadJson: makeExecutionReport({ checks: { lint: { status: "fail", details: "errors" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } } }),
        });
      }
      return Promise.resolve(null);
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });
});
