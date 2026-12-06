import { describe, it, expect, vi, afterEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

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
    state: RunState.Planning,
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
    getPRDiff: vi.fn().mockResolvedValue(""),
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
    linearClient,
    githubClient,
    logger,
    reviewerAgent,
    planReviewerAgent,
  };
}

describe("OrchestratorService comment formatting", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("formatPlanComment includes Open Questions and Risks sections when the plan has them (via runPlanReview's approval comment)", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const plan = makePlan({
      openQuestions: [
        { id: "q1", question: "Should we use lib X?", requiredForExecution: true },
        { id: "q2", question: "Optional cleanup?", requiredForExecution: false },
      ],
      risks: ["Might break legacy consumers", "Timeline is tight"],
    });

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, plan)) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({
      overallVerdict: "approved",
      summary: "Looks good",
      findings: [],
    });
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("Open Questions");
    expect(comment).toContain("Should we use lib X?");
    expect(comment).toContain("*blocks execution*");
    expect(comment).toContain("Optional cleanup?");
    expect(comment).toContain("Risks");
    expect(comment).toContain("Might break legacy consumers");
    expect(comment).toContain("Timeline is tight");
    expect(comment).toContain("Reply `/approve-plan`");
  });

  it("formatPlanComment omits Open Questions and Risks sections when the plan has none", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const plan = makePlan({ openQuestions: [], risks: [] });
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, plan)) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({
      overallVerdict: "approved",
      summary: "Looks good",
      findings: [],
    });
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).not.toContain("Open Questions");
    expect(comment).not.toContain("**Risks:**");
  });

  it("formatPlanReviewComment renders findings with affectedStepId when changes are requested", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanRevision").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    const planReview: PlanReview = {
      reviewId: "pr-1",
      summary: "Needs a tweak",
      findings: [
        {
          id: "f1",
          severity: "blocker",
          type: "gap",
          affectedStepId: "s1",
          title: "Missing error handling",
          details: "Step 1 doesn't handle failures",
        },
      ],
      overallVerdict: "changes_requested",
    };
    planReviewerAgent.run.mockResolvedValue(planReview);
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.PlanRevision }));

    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as string;
    expect(comment).toContain("AI Plan Review");
    expect(comment).toContain("Changes Requested");
    expect(comment).toContain("[BLOCKER]");
    expect(comment).toContain("Missing error handling");
    expect(comment).toContain("(step s1)");
    expect(comment).toContain("Step 1 doesn't handle failures");
  });

  it("formatExecutionReportComment collapses the file list behind <details> above the threshold and shows notes", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    const report = makeExecutionReport({
      filesChanged: manyFiles,
      notes: ["Had to refactor the helper", "Second note"],
    });

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    deps.executorAgent.run.mockResolvedValue({ report, prNumber: 7 });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(comment).toContain("<details>");
    expect(comment).toContain(`Files changed (${manyFiles.length})`);
    expect(comment).toContain("src/file0.ts");
    expect(comment).toContain("### Notes");
    expect(comment).toContain("Had to refactor the helper");
    expect(comment).toContain(":white_check_mark:");
  });

  it("formatExecutionReportComment shows a flat file list below the threshold, omits Notes when empty, and marks failing checks", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runReview").mockResolvedValue(makeRun({ state: RunState.AddressingReview }));

    const report = makeExecutionReport({
      filesChanged: ["src/a.ts", "src/b.ts"],
      notes: [],
      checks: {
        lint: { status: "fail", details: "lint error" },
        typecheck: { status: "skip", details: "n/a" },
        tests: { status: "pass", details: "ok" },
      },
    });

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 1, makePlan())) : Promise.resolve(null),
    );
    deps.executorAgent.run.mockResolvedValue({ report, prNumber: 7 });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AIReview }));

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(comment).not.toContain("<details>");
    expect(comment).toContain("Files changed (2)");
    expect(comment).not.toContain("### Notes");
    expect(comment).toContain(":x:");
    expect(comment).toContain(":heavy_minus_sign:");
  });

  it("formatCodeReviewComment renders findings with a lineHint", async () => {
    const { deps, runRepo, artifactRepo, linearClient, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runRemediation").mockResolvedValue(makeRun({ state: RunState.AIReview }));

    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AIReview }));
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(asArtifact("ExecutionReport", 1, makeExecutionReport()));
      if (type === "Plan") return Promise.resolve(asArtifact("Plan", 1, makePlan()));
      return Promise.resolve(null);
    });
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "Found a bug",
      findings: [
        {
          id: "f1",
          severity: "important",
          type: "bug",
          file: "src/a.ts",
          lineHint: 42,
          title: "Null check missing",
          details: "Could throw",
        },
      ],
      overallVerdict: "changes_requested",
    });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AIReview }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));

    await svc.runReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("AI Code Review"),
    )?.[1] as string;
    expect(comment).toContain("src/a.ts:42");
    expect(comment).toContain("Null check missing");
  });
});

describe("OrchestratorService.buildTaskBundle branches (via rejectPlan)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function buildRejectPlanDeps() {
    const { deps, runRepo, artifactRepo, linearClient, githubClient, logger } = buildDeps();
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_: string, type: string) =>
      type === "Plan" ? Promise.resolve(asArtifact("Plan", 2, makePlan({ planVersion: 2 }))) : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(makeRun({ planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }));
    deps.plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    return { deps, linearClient, githubClient, logger };
  }

  it("uses the remote default branch and logs a warning when it differs from the configured value", async () => {
    const { deps, githubClient, logger } = buildRejectPlanDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    githubClient.getDefaultBranch.mockResolvedValue("develop");

    await svc.rejectPlan("run-1");

    expect(deps.plannerAgent.run.mock.calls[0]?.[0]).toMatchObject({
      repo: expect.objectContaining({ defaultBranch: "develop" }),
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", config: "main", remote: "develop" }),
      "Config defaultBranch differs from GitHub, using remote value",
    );
  });

  it("falls back to the configured default branch and logs a warning when GitHub lookup throws", async () => {
    const { deps, githubClient, logger } = buildRejectPlanDeps();
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    githubClient.getDefaultBranch.mockRejectedValue(new Error("GitHub unreachable"));

    await svc.rejectPlan("run-1");

    expect(deps.plannerAgent.run.mock.calls[0]?.[0]).toMatchObject({
      repo: expect.objectContaining({ defaultBranch: "main" }),
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", error: "GitHub unreachable" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
  });
});
