import { describe, it, expect, vi } from "vitest";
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
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/repo/worktree",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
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
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "All green.",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Looks ok",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function asArtifact(overrides: { type: string; version: number; payloadJson: unknown }): Artifact {
  return {
    id: `artifact-${overrides.type}-${overrides.version}`,
    runId: "run-1",
    type: overrides.type as Artifact["type"],
    version: overrides.version,
    payloadJson: overrides.payloadJson,
    rawText: JSON.stringify(overrides.payloadJson),
    createdAt: new Date(),
  };
}

interface TestStore {
  run: Run;
  artifacts: Artifact[];
}

function buildDeps(store: TestStore) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve(store.run)),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.run = { ...store.run, state: newState };
      return Promise.resolve(store.run);
    }),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve(store.run);
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params);
      store.artifacts.push(a);
      return Promise.resolve(a);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...store.artifacts])),
    findLatestByType: vi.fn().mockImplementation((_runId: string, type: string) => {
      const matching = store.artifacts.filter((a) => a.type === type);
      if (matching.length === 0) return Promise.resolve(null);
      return Promise.resolve(matching.reduce((best, cur) => (cur.version > best.version ? cur : best)));
    }),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff --git a/src/foo.ts b/src/foo.ts"),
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

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map([["f1", 101]])),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = {
    run: vi.fn().mockImplementation(() => {
      const review = makeReview();
      store.artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: review }));
      return Promise.resolve(review);
    }),
  };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/repo"),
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

describe("OrchestratorService.runReview", () => {
  it("throws a PolicyViolationError when the run is not in AIReview state", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.Implementing }),
      artifacts: [asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() })],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toMatchObject({
      rule: "review_requires_ai_review_state",
    });
  });

  it("throws a PolicyViolationError when there is no PR number", async () => {
    const store: TestStore = {
      run: makeRun({ prNumber: null }),
      artifacts: [asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() })],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toMatchObject({ rule: "review_requires_pr" });
  });

  it("throws a PolicyViolationError when there is no execution report", async () => {
    const store: TestStore = { run: makeRun(), artifacts: [] };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toMatchObject({
      rule: "review_requires_execution_report",
    });
  });

  it("approved verdict: does not post findings, transitions to ReadyForHumanReview via markReady", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.runReview("run-1");

    expect(built.githubSync.postReviewFindings).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(built.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
  });

  it("fetches the PR diff via githubClient when a prNumber exists", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await svc.runReview("run-1");

    expect(built.githubClient.getPRDiff).toHaveBeenCalledWith("test-repo", 42);
  });

  it("changes_requested verdict: posts findings to GitHub and chains into runRemediation with the comment map", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
    };
    const built = buildDeps(store);
    built.reviewerAgent.run.mockResolvedValue(
      makeReview({
        overallVerdict: "changes_requested",
        findings: [
          {
            id: "f1",
            severity: "important",
            type: "bug",
            file: "src/foo.ts",
            title: "Bug",
            details: "Null check missing",
          },
        ],
      }),
    );
    const svc = new OrchestratorService(built.deps as never);
    const runRemediationSpy = vi.spyOn(svc, "runRemediation").mockResolvedValue(store.run);

    await svc.runReview("run-1");

    expect(built.githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.arrayContaining([expect.objectContaining({ id: "f1" })]),
      "changes_requested",
    );
    expect(built.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Changes Requested"),
    );
    expect(runRemediationSpy).toHaveBeenCalledWith("run-1", { f1: 101 });

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REVIEW_CHANGES_REQUESTED);
  });

  it("does not post findings to GitHub when the verdict requests changes but there are no findings", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
    };
    const built = buildDeps(store);
    built.reviewerAgent.run.mockResolvedValue(
      makeReview({ overallVerdict: "changes_requested", findings: [] }),
    );
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "runRemediation").mockResolvedValue(store.run);

    await svc.runReview("run-1");

    expect(built.githubSync.postReviewFindings).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runRemediation", () => {
  function buildRemediationArtifacts(review: Review, executionReport: ExecutionReport): Artifact[] {
    return [
      asArtifact({ type: "Review", version: 1, payloadJson: review }),
      asArtifact({ type: "ExecutionReport", version: 1, payloadJson: executionReport }),
    ];
  }

  it("throws a PolicyViolationError when the run is not in AddressingReview state", async () => {
    const review = makeReview({ overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }] });
    const store: TestStore = {
      run: makeRun({ state: RunState.AIReview }),
      artifacts: buildRemediationArtifacts(review, makeExecutionReport()),
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toMatchObject({
      rule: "remediate_requires_addressing_review_state",
    });
  });

  it("throws a PolicyViolationError when there is no review artifact", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.AddressingReview }), artifacts: [] };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toMatchObject({
      rule: "remediate_requires_review",
    });
  });

  it("happy path: remediates, pushes a commit, posts comments, syncs GitHub, and marks ready", async () => {
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }],
    });
    const executionReport = makeExecutionReport();
    const newExecutionReport = makeExecutionReport({ executionVersion: 2, score: 0.95 });
    const store: TestStore = {
      run: makeRun({ state: RunState.AddressingReview }),
      artifacts: buildRemediationArtifacts(review, executionReport),
    };
    const built = buildDeps(store);
    built.deps.remediationAgent.run = vi.fn().mockResolvedValue({
      reviewId: review.reviewId,
      resolution: [{ findingId: "f1", status: "accepted", action: "Fixed", rationale: "Real bug" }],
      readyForHumanReview: true,
      executionReport: newExecutionReport,
    });
    const svc = new OrchestratorService(built.deps as never);
    const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(store.run);

    const result = await svc.runRemediation("run-1", { f1: 101 });

    expect(built.deps.gitService.commitAndPush).toHaveBeenCalledWith(
      "/repo/worktree",
      "ai/run-1",
      expect.stringContaining("Remediation"),
    );
    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(built.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Execution Report"),
    );
    expect(built.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("Remediation Summary"),
    );
    expect(built.githubSync.postExecutionReportUpdate).toHaveBeenCalledWith(
      "test-repo",
      42,
      newExecutionReport,
    );
    expect(built.githubSync.postRemediationResolutions).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.arrayContaining([expect.objectContaining({ findingId: "f1" })]),
      { f1: 101 },
    );
    expect(markReadySpy).toHaveBeenCalledWith("run-1");

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REMEDIATION_FINISHED);
    expect(eventTypes).toContain(RunEvent.REVIEW_APPROVED);
  });

  it("skips commitAndPush and GitHub sync when the run has no branchName / prNumber", async () => {
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }],
    });
    const newExecutionReport = makeExecutionReport({ executionVersion: 2 });
    const store: TestStore = {
      run: makeRun({ state: RunState.AddressingReview, branchName: null, prNumber: null }),
      artifacts: buildRemediationArtifacts(review, makeExecutionReport()),
    };
    const built = buildDeps(store);
    built.deps.remediationAgent.run = vi.fn().mockResolvedValue({
      reviewId: review.reviewId,
      resolution: [],
      readyForHumanReview: true,
      executionReport: newExecutionReport,
    });
    const svc = new OrchestratorService(built.deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(store.run);

    await svc.runRemediation("run-1");

    expect(built.deps.gitService.commitAndPush).not.toHaveBeenCalled();
    expect(built.githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(built.githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.markReady", () => {
  it("throws a PolicyViolationError when there is no PR number", async () => {
    const store: TestStore = { run: makeRun({ prNumber: null }), artifacts: [] };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.markReady("run-1")).rejects.toThrow(PolicyViolationError);
  });

  it("throws when checks are failing even if the review is approved", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({
          type: "ExecutionReport",
          version: 1,
          payloadJson: makeExecutionReport({
            checks: {
              lint: { status: "pass", details: "ok" },
              typecheck: { status: "pass", details: "ok" },
              tests: { status: "fail", details: "regression" },
            },
          }),
        }),
        asArtifact({ type: "Review", version: 1, payloadJson: makeReview() }),
      ],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.markReady("run-1")).rejects.toMatchObject({
      rule: "ready_requires_green_checks",
    });
  });

  it("posts the completion comment when all checks pass and the review is approved", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
        asArtifact({ type: "Review", version: 1, payloadJson: makeReview() }),
      ],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.markReady("run-1");

    expect(built.linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "AI workflow complete. Issue marked as **Ready for Human Review**.",
    );
    expect(result).toBe(store.run);
  });
});
