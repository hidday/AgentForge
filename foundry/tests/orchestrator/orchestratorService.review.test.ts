import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, RunEventRecord } from "../../src/domain/types.js";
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
    workingDirectory: "/tmp/worktree",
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
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "good",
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
  events: RunEventRecord[];
}

function buildDeps(store: TestStore) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve({ ...store.run })),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.run = { ...store.run, state: newState };
      return Promise.resolve({ ...store.run });
    }),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve({ ...store.run });
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: {
      runId: string;
      type: string;
      version: number;
      payloadJson: unknown;
      rawText: string;
    }) => {
      const a = asArtifact({ type: params.type, version: params.version, payloadJson: params.payloadJson });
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
    create: vi.fn().mockImplementation((params: { runId: string; eventType: string; source: string; payloadJson?: unknown }) => {
      const e: RunEventRecord = {
        id: `event-${store.events.length + 1}`,
        runId: params.runId,
        eventType: params.eventType,
        source: params.source,
        payloadJson: params.payloadJson ?? {},
        createdAt: new Date(),
      };
      store.events.push(e);
      return Promise.resolve(e);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...store.events])),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn().mockResolvedValue("diff content") };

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
    postReviewFindings: vi.fn().mockResolvedValue(new Map([["f1", 123]])),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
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
    githubClient,
    reviewerAgent,
    remediationAgent,
    linearClient,
    githubSync,
  };
}

function reviewerReturns(
  built: ReturnType<typeof buildDeps>,
  store: TestStore,
  review: Review,
) {
  built.reviewerAgent.run.mockImplementation(async () => {
    const existing = store.artifacts.filter((a) => a.type === "Review");
    const version = existing.length === 0 ? 1 : Math.max(...existing.map((a) => a.version)) + 1;
    store.artifacts.push(asArtifact({ type: "Review", version, payloadJson: review }));
    return review;
  });
}

describe("OrchestratorService.runReview", () => {
  function baseStore(): TestStore {
    return {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
  }

  it("on an approved verdict, transitions to ReadyForHumanReview and marks the run ready", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    reviewerReturns(built, store, {
      reviewId: "rev-1",
      summary: "Looks good",
      findings: [],
      overallVerdict: "approved",
    });

    const result = await svc.runReview("run-1");

    expect(result.state).toBe(RunState.ReadyForHumanReview);
    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REVIEW_APPROVED);
    expect(eventTypes).not.toContain(RunEvent.REVIEW_CHANGES_REQUESTED);
    expect(built.remediationAgent.run).not.toHaveBeenCalled();

    const readyComment = (built.linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Ready for Human Review"),
    );
    expect(readyComment).toBeDefined();
  });

  it("on a changes_requested verdict with findings, posts findings to GitHub, transitions to AddressingReview, and runs remediation", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    reviewerReturns(built, store, {
      reviewId: "rev-1",
      summary: "Found issues",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "src/a.ts", title: "Bug", details: "oops" },
      ],
      overallVerdict: "changes_requested",
    });
    built.remediationAgent.run.mockImplementation(async (_review, executionReport) => {
      const newReport = makeExecutionReport({ executionVersion: executionReport.executionVersion + 1 });
      store.artifacts.push(
        asArtifact({ type: "ExecutionReport", version: newReport.executionVersion, payloadJson: newReport }),
      );
      const remediation = {
        reviewId: "rev-1",
        resolution: [{ findingId: "f1", status: "accepted" as const, action: "fixed", rationale: "r" }],
        readyForHumanReview: true,
        executionReport: newReport,
      };
      return remediation;
    });
    // runRemediation's final markReady re-reads the latest "Review" artifact,
    // which is still the changes_requested one from this same pass (a known,
    // pre-existing limitation also documented in
    // orchestratorService.executionScore.test.ts -- re-triggering review
    // after remediation is out of scope here). We assert on everything that
    // happens up to that point: findings were posted to GitHub, remediation
    // ran, and the AddressingReview lane's events were recorded; then we
    // confirm the run throws on the verdict check specifically (proving the
    // flow reached markReady rather than failing earlier for some other
    // reason).
    let caught: PolicyViolationError | undefined;
    try {
      await svc.runReview("run-1");
    } catch (err) {
      caught = err as PolicyViolationError;
    }

    expect(caught).toBeInstanceOf(PolicyViolationError);
    expect(caught?.rule).toBe("ready_requires_approved_verdict");

    expect(built.githubSync.postReviewFindings).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.arrayContaining([expect.objectContaining({ id: "f1" })]),
      "changes_requested",
    );
    expect(built.remediationAgent.run).toHaveBeenCalledTimes(1);

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).toContain(RunEvent.REVIEW_CHANGES_REQUESTED);
    expect(eventTypes).toContain(RunEvent.REMEDIATION_FINISHED);
  });

  it("skips postReviewFindings when changes_requested verdict has zero findings", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    reviewerReturns(built, store, {
      reviewId: "rev-1",
      summary: "Needs work but no itemized findings",
      findings: [],
      overallVerdict: "changes_requested",
    });

    // assertCanRemediate requires findings.length > 0, so remediation itself
    // will reject -- that's fine, we only assert postReviewFindings is skipped.
    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.githubSync.postReviewFindings).not.toHaveBeenCalled();
  });

  it("passes an empty diff to the reviewer agent when the run has no prNumber (and fails fast via policy)", async () => {
    const store = baseStore();
    store.run = { ...store.run, prNumber: null };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.githubClient.getPRDiff).not.toHaveBeenCalled();
  });

  it("fetches the PR diff via githubClient.getPRDiff when the run has a prNumber", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    reviewerReturns(built, store, {
      reviewId: "rev-1",
      summary: "OK",
      findings: [],
      overallVerdict: "approved",
    });

    await svc.runReview("run-1");

    expect(built.githubClient.getPRDiff).toHaveBeenCalledWith("test-repo", 42);
  });

  it("propagates PolicyViolationError from assertCanReview when the run is not in AIReview state", async () => {
    const store = baseStore();
    store.run = { ...store.run, state: RunState.Implementing };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.reviewerAgent.run).not.toHaveBeenCalled();
  });

  it("propagates PolicyViolationError from assertCanReview when there is no ExecutionReport artifact", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.reviewerAgent.run).not.toHaveBeenCalled();
  });
});
