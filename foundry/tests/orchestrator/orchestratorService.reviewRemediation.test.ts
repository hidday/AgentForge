import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, ArtifactType } from "../../src/domain/types.js";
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
    planVersion: 5,
    approvedPlanVersion: 5,
    plannerRuntime: null,
    executorRuntime: "claude-code",
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wt",
    latestArtifactVersion: 5,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Did the thing",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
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
    reviewId: "rev-1",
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
    type: "Plan",
    version: 5,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function makeFakeRunRepo(initialRun: Run) {
  let current = { ...initialRun };
  return {
    findById: vi.fn(async (id: string) => (id === current.id ? { ...current } : null)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    update: vi.fn(async (_id: string, patch: Partial<Run>) => {
      current = { ...current, ...patch };
      return { ...current };
    }),
    updateState: vi.fn(async (_id: string, state: RunState) => {
      current = { ...current, state };
      return { ...current };
    }),
    getCurrent: () => current,
  };
}

function makeFakeArtifactRepo(initial: Partial<Record<ArtifactType, unknown>> = {}) {
  const store = new Map<string, Artifact>();
  for (const [type, payload] of Object.entries(initial)) {
    store.set(type, makeArtifact({ type: type as ArtifactType, payloadJson: payload }));
  }
  return {
    create: vi.fn(async (params: { type: ArtifactType; [k: string]: unknown }) => {
      const artifact = makeArtifact(params as Partial<Artifact>);
      store.set(params.type, artifact);
      return artifact;
    }),
    findByRunId: vi.fn(async () => Array.from(store.values())),
    findLatestByType: vi.fn(async (_runId: string, type: string) => store.get(type) ?? null),
  };
}

function buildDeps(run: Run, artifacts: Partial<Record<ArtifactType, unknown>> = {}) {
  const runRepo = makeFakeRunRepo(run);
  const artifactRepo = makeFakeArtifactRepo(artifacts);
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/run-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff content"),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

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

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const deps = {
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
    dashboardEmitter: undefined,
  };

  return {
    deps,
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
  beforeEach(() => vi.clearAllMocks());

  it("approves: persists reviewerRuntime, transitions to ReadyForHumanReview, and calls markReady", async () => {
    const run = makeRun();
    const executionReport = makeExecutionReport();
    const { deps, runRepo, reviewerAgent, githubSync } = buildDeps(run, {
      ExecutionReport: executionReport,
      Plan: { planVersion: 5, steps: [], openQuestions: [], risks: [], confidence: 0.9 },
    });
    reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved", findings: [] }));
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    const result = await svc.runReview("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { reviewerRuntime: "codex" });
    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(runRepo.getCurrent().state).toBe(RunState.ReadyForHumanReview);
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("requests changes: posts findings to GitHub, comments on Linear, and hands off to runRemediation with the comment map", async () => {
    const run = makeRun();
    const executionReport = makeExecutionReport();
    const { deps, reviewerAgent, githubSync, linearClient } = buildDeps(run, {
      ExecutionReport: executionReport,
      Plan: { planVersion: 5, steps: [], openQuestions: [], risks: [], confidence: 0.9 },
    });
    const findings = [
      {
        id: "f1",
        severity: "important" as const,
        type: "bug",
        file: "src/foo.ts",
        title: "Off by one",
        details: "Loop bound is wrong",
      },
    ];
    reviewerAgent.run.mockResolvedValue(
      makeReview({ overallVerdict: "changes_requested", findings }),
    );
    githubSync.postReviewFindings.mockResolvedValue(new Map([["f1", 10]]));
    const svc = new OrchestratorService(deps as never);
    const remediationSpy = vi
      .spyOn(svc, "runRemediation")
      .mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runReview("run-1");

    expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      findings,
      "changes_requested",
    );
    expect(remediationSpy).toHaveBeenCalledWith("run-1", { f1: 10 });
    expect(
      linearClient.postComment.mock.calls.some((c: unknown[]) =>
        (c[1] as string).includes("Changes Requested"),
      ),
    ).toBe(true);
  });

  it("does not post findings to GitHub when there are no findings, even though a PR number exists", async () => {
    const run = makeRun();
    const executionReport = makeExecutionReport();
    const { deps, githubClient, reviewerAgent, githubSync } = buildDeps(run, {
      ExecutionReport: executionReport,
      Plan: { planVersion: 5, steps: [], openQuestions: [], risks: [], confidence: 0.9 },
    });
    reviewerAgent.run.mockResolvedValue(
      makeReview({ overallVerdict: "changes_requested", findings: [] }),
    );
    const svc = new OrchestratorService(deps as never);
    const remediationSpy = vi.spyOn(svc, "runRemediation").mockResolvedValue(run);

    await svc.runReview("run-1");

    expect(githubClient.getPRDiff).toHaveBeenCalledWith("test-repo", 42);
    expect(reviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      executionReport,
      "diff content",
      expect.anything(),
      "run-1",
    );
    expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(remediationSpy).toHaveBeenCalledWith("run-1", {});
  });

  it("throws a PolicyViolationError when the run is not in AIReview state", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { deps, reviewerAgent } = buildDeps(run, { ExecutionReport: makeExecutionReport() });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(reviewerAgent.run).not.toHaveBeenCalled();
  });

  it("throws a PolicyViolationError when there is no execution report", async () => {
    const run = makeRun();
    const { deps, reviewerAgent } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(reviewerAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runRemediation", () => {
  beforeEach(() => vi.clearAllMocks());

  function addressingReviewRun(overrides: Partial<Run> = {}): Run {
    return makeRun({ state: RunState.AddressingReview, ...overrides });
  }

  it("commits remediation changes, syncs GitHub, posts comments, and marks ready", async () => {
    const run = addressingReviewRun();
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "important" as const, type: "bug", file: "a.ts", title: "t", details: "d" },
      ],
    });
    const executionReport = makeExecutionReport({ executionVersion: 1, score: 0.5 });
    const { deps, runRepo, gitService, remediationAgent, linearClient, githubSync } = buildDeps(run, {
      Review: review,
      ExecutionReport: executionReport,
    });
    const newReport = makeExecutionReport({ executionVersion: 2, score: 0.95 });
    remediationAgent.run.mockResolvedValue({
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed it", rationale: "r" }],
      readyForHumanReview: true,
      executionReport: newReport,
      reviewId: "rev-1",
    });
    const svc = new OrchestratorService(deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(makeRun());

    const commentMap = { f1: 10 };
    await svc.runRemediation("run-1", commentMap);

    expect(gitService.assertBranch).toHaveBeenCalledWith("/tmp/wt", "ai/run-1");
    expect(remediationAgent.run).toHaveBeenCalledWith(review, executionReport, "/tmp/wt", "run-1");
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/wt",
      "ai/run-1",
      expect.stringContaining("Remediation"),
    );
    expect(runRepo.update).toHaveBeenCalledWith("run-1", { remediationRuntime: "claude-code" });
    expect(linearClient.postComment).toHaveBeenCalledTimes(2);
    expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith("test-repo", 42, newReport);
    expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith(
      "test-repo",
      42,
      [{ findingId: "f1", status: "accepted", action: "fixed it", rationale: "r" }],
      commentMap,
    );
    expect(markReadySpy).toHaveBeenCalledWith("run-1");
  });

  it("skips git operations when the run has no branch", async () => {
    const run = addressingReviewRun({ branchName: null });
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important" as const, type: "bug", file: "a.ts", title: "t", details: "d" }],
    });
    const { deps, gitService, remediationAgent } = buildDeps(run, {
      Review: review,
      ExecutionReport: makeExecutionReport(),
    });
    remediationAgent.run.mockResolvedValue({
      resolution: [],
      readyForHumanReview: true,
      executionReport: makeExecutionReport(),
      reviewId: "rev-1",
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun());

    await svc.runRemediation("run-1");

    expect(gitService.assertBranch).not.toHaveBeenCalled();
    expect(gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("skips GitHub sync when the run has no PR number", async () => {
    const run = addressingReviewRun({ prNumber: null });
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important" as const, type: "bug", file: "a.ts", title: "t", details: "d" }],
    });
    const { deps, githubSync, remediationAgent } = buildDeps(run, {
      Review: review,
      ExecutionReport: makeExecutionReport(),
    });
    remediationAgent.run.mockResolvedValue({
      resolution: [],
      readyForHumanReview: true,
      executionReport: makeExecutionReport(),
      reviewId: "rev-1",
    });
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun());

    await svc.runRemediation("run-1");

    expect(githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });

  it("throws a PolicyViolationError when there is no review artifact", async () => {
    const run = addressingReviewRun();
    const { deps, remediationAgent } = buildDeps(run, { ExecutionReport: makeExecutionReport() });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
    expect(remediationAgent.run).not.toHaveBeenCalled();
  });

  it("throws a PolicyViolationError when the review verdict is not changes_requested", async () => {
    const run = addressingReviewRun();
    const review = makeReview({ overallVerdict: "approved", findings: [] });
    const { deps, remediationAgent } = buildDeps(run, {
      Review: review,
      ExecutionReport: makeExecutionReport(),
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
    expect(remediationAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.markReady", () => {
  beforeEach(() => vi.clearAllMocks());

  it("posts the completion comment when execution + review pass all policy checks", async () => {
    const run = makeRun({ state: RunState.AIReview });
    const review = makeReview({ overallVerdict: "approved", findings: [] });
    const { deps, linearClient, logger } = buildDeps(run, {
      Review: review,
      ExecutionReport: makeExecutionReport(),
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.markReady("run-1");

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Ready for Human Review"),
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1" }),
      "Run marked as ready for human review",
    );
    expect(result.id).toBe("run-1");
  });

  it("throws when there is no PR number", async () => {
    const run = makeRun({ prNumber: null });
    const { deps, linearClient } = buildDeps(run, {
      Review: makeReview({ overallVerdict: "approved" }),
      ExecutionReport: makeExecutionReport(),
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
    expect(linearClient.postComment).not.toHaveBeenCalled();
  });

  it("throws when a check (lint/typecheck/tests) failed", async () => {
    const run = makeRun();
    const executionReport = makeExecutionReport({
      checks: {
        lint: { status: "fail", details: "errors" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "ok" },
      },
    });
    const { deps } = buildDeps(run, {
      Review: makeReview({ overallVerdict: "approved" }),
      ExecutionReport: executionReport,
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("throws when there are unresolved blocker findings", async () => {
    const run = makeRun();
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "blocker" as const, type: "bug", file: "a.ts", title: "t", details: "d" },
      ],
    });
    const { deps } = buildDeps(run, { Review: review, ExecutionReport: makeExecutionReport() });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });
});
