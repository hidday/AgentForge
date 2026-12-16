import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, RunEventRecord } from "../../src/domain/types.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";
import type { Remediation } from "../../src/schemas/remediation.js";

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
    summary: "Initial implementation.",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "fail", details: "regression" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.5,
    scoreRationale: "not yet green",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Found a bug",
    findings: [
      { id: "f1", severity: "important", type: "bug", file: "src/a.ts", title: "Bug", details: "oops" },
    ],
    overallVerdict: "changes_requested",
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
    getIssue: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn() };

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
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    }),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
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
    gitService,
    remediationAgent,
    linearClient,
    githubSync,
  };
}

function remediationReturns(
  built: ReturnType<typeof buildDeps>,
  store: TestStore,
  prevReport: ExecutionReport,
) {
  const remediation: Remediation = {
    reviewId: "rev-1",
    resolution: [{ findingId: "f1", status: "accepted", action: "Fixed the bug", rationale: "Confirmed real" }],
    readyForHumanReview: true,
    executionReport: makeExecutionReport({
      executionVersion: prevReport.executionVersion + 1,
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "all green" },
      },
      score: 0.9,
      scoreRationale: "fixed",
    }),
  };
  built.remediationAgent.run.mockImplementation(async () => {
    store.artifacts.push(
      asArtifact({
        type: "ExecutionReport",
        version: remediation.executionReport.executionVersion,
        payloadJson: remediation.executionReport,
      }),
    );
    return remediation;
  });
  return remediation;
}

describe("OrchestratorService.runRemediation", () => {
  function baseStore(): TestStore {
    return {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Review", version: 1, payloadJson: makeReview() }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
  }

  it("checkpoints via assertBranch (no commit) when the run has a branchName, then commits+pushes after remediation", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    remediationReturns(built, store, makeExecutionReport());

    let caught: PolicyViolationError | undefined;
    try {
      await svc.runRemediation("run-1");
    } catch (err) {
      caught = err as PolicyViolationError;
    }
    // markReady re-reads the still-"changes_requested" Review (same documented
    // limitation as orchestratorService.executionScore.test.ts).
    expect(caught?.rule).toBe("ready_requires_approved_verdict");

    expect(built.gitService.assertBranch).toHaveBeenCalledWith("/tmp/worktree", "ai/run-1");
    expect(built.gitService.commitAndPush).toHaveBeenCalledWith(
      "/tmp/worktree",
      "ai/run-1",
      expect.stringContaining("Remediation"),
    );
  });

  it("skips assertBranch/commitAndPush entirely when the run has no branchName", async () => {
    const store = baseStore();
    store.run = { ...store.run, branchName: null };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    remediationReturns(built, store, makeExecutionReport());

    try {
      await svc.runRemediation("run-1");
    } catch {
      // expected -- see markReady limitation note above
    }

    expect(built.gitService.assertBranch).not.toHaveBeenCalled();
    expect(built.gitService.commitAndPush).not.toHaveBeenCalled();
  });

  it("skips GitHub sync calls (postExecutionReportUpdate / postRemediationResolutions) when the run has no prNumber", async () => {
    const store = baseStore();
    store.run = { ...store.run, prNumber: null };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    remediationReturns(built, store, makeExecutionReport());

    try {
      await svc.runRemediation("run-1");
    } catch {
      // expected
    }

    expect(built.githubSync.postExecutionReportUpdate).not.toHaveBeenCalled();
    expect(built.githubSync.postRemediationResolutions).not.toHaveBeenCalled();
  });

  it("posts the new ExecutionReport and remediation resolutions to GitHub when the run has a prNumber", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    const remediation = remediationReturns(built, store, makeExecutionReport());

    try {
      await svc.runRemediation("run-1", { f1: 555 });
    } catch {
      // expected
    }

    expect(built.githubSync.postExecutionReportUpdate).toHaveBeenCalledWith(
      "test-repo",
      42,
      remediation.executionReport,
    );
    expect(built.githubSync.postRemediationResolutions).toHaveBeenCalledWith(
      "test-repo",
      42,
      remediation.resolution,
      { f1: 555 },
    );
  });

  it("posts both the updated ExecutionReport comment and the remediation summary comment to Linear, execution report first", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    remediationReturns(built, store, makeExecutionReport());

    try {
      await svc.runRemediation("run-1");
    } catch {
      // expected
    }

    const calls = (built.linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls;
    const executionReportCallIndex = calls.findIndex(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    );
    const remediationCallIndex = calls.findIndex(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Remediation Summary"),
    );
    expect(executionReportCallIndex).toBeGreaterThanOrEqual(0);
    expect(remediationCallIndex).toBeGreaterThan(executionReportCallIndex);
  });

  it("records REMEDIATION_FINISHED before attempting REVIEW_APPROVED/markReady", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);
    remediationReturns(built, store, makeExecutionReport());

    try {
      await svc.runRemediation("run-1");
    } catch {
      // expected
    }

    const eventTypes = built.eventRepo.create.mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes.indexOf(RunEvent.REMEDIATION_FINISHED)).toBeGreaterThanOrEqual(0);
    expect(eventTypes.indexOf(RunEvent.REMEDIATION_FINISHED)).toBeLessThan(
      eventTypes.indexOf(RunEvent.REVIEW_APPROVED),
    );
  });

  it("propagates PolicyViolationError from assertCanRemediate when the run is not in AddressingReview, and never invokes the remediation agent", async () => {
    const store = baseStore();
    store.run = { ...store.run, state: RunState.AIReview };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.remediationAgent.run).not.toHaveBeenCalled();
  });

  it("propagates PolicyViolationError from assertCanRemediate when the latest Review has no findings", async () => {
    const store: TestStore = {
      run: makeRun(),
      artifacts: [
        asArtifact({ type: "Review", version: 1, payloadJson: makeReview({ findings: [] }) }),
        asArtifact({ type: "ExecutionReport", version: 1, payloadJson: makeExecutionReport() }),
      ],
      events: [],
    };
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    await expect(svc.runRemediation("run-1")).rejects.toThrow(PolicyViolationError);
    expect(built.remediationAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.markReady", () => {
  function baseStore(overrides: { run?: Partial<Run>; review?: Review; report?: ExecutionReport } = {}): TestStore {
    const artifacts: Artifact[] = [];
    if (overrides.review !== null) {
      artifacts.push(asArtifact({ type: "Review", version: 1, payloadJson: overrides.review ?? makeReview({ overallVerdict: "approved", findings: [] }) }));
    }
    if (overrides.report !== null) {
      artifacts.push(
        asArtifact({
          type: "ExecutionReport",
          version: 1,
          payloadJson:
            overrides.report ??
            makeExecutionReport({
              checks: {
                lint: { status: "pass", details: "ok" },
                typecheck: { status: "pass", details: "ok" },
                tests: { status: "pass", details: "ok" },
              },
            }),
        }),
      );
    }
    return {
      run: makeRun({ state: RunState.ReadyForHumanReview, ...overrides.run }),
      artifacts,
      events: [],
    };
  }

  it("posts the 'Ready for Human Review' comment when the policy checks pass", async () => {
    const store = baseStore();
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    const result = await svc.markReady("run-1");

    const comment = (built.linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Ready for Human Review"),
    );
    expect(comment).toBeDefined();
    expect(result).toBeDefined();
  });

  it("throws PolicyViolationError 'ready_requires_review' when there is no Review artifact", async () => {
    const store = baseStore({ review: null as unknown as Review });
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    try {
      await svc.markReady("run-1");
      throw new Error("expected throw");
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_review");
    }
    expect(built.linearClient.postComment).not.toHaveBeenCalled();
  });

  it("throws PolicyViolationError 'ready_requires_execution_report' when there is no ExecutionReport artifact", async () => {
    const store = baseStore({ report: null as unknown as ExecutionReport });
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    try {
      await svc.markReady("run-1");
      throw new Error("expected throw");
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_execution_report");
    }
  });

  it("throws PolicyViolationError 'ready_requires_blockers_resolved' when the review has unresolved blocker findings", async () => {
    const store = baseStore({
      review: makeReview({
        overallVerdict: "approved",
        findings: [{ id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" }],
      }),
    });
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    try {
      await svc.markReady("run-1");
      throw new Error("expected throw");
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_blockers_resolved");
    }
  });

  it("throws PolicyViolationError 'ready_requires_pr' when the run has no prNumber", async () => {
    const store = baseStore({ run: { prNumber: null } });
    const built = buildDeps(store);
    const svc = new OrchestratorService(built.deps as never);

    try {
      await svc.markReady("run-1");
      throw new Error("expected throw");
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_pr");
    }
  });
});
