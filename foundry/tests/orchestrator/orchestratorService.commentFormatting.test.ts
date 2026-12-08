import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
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
    prNumber: null,
    state: RunState.PlanReview,
    planVersion: 1,
    approvedPlanVersion: null,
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
    summary: "Implemented the feature",
    filesChanged: ["src/foo.ts"],
    commits: [],
    checks: {
      lint: { status: "pass" },
      typecheck: { status: "pass" },
      tests: { status: "pass" },
    },
    notes: [],
    ...overrides,
  } as ExecutionReport;
}

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "artifact-1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date(),
    ...overrides,
  };
}

function repoEntry() {
  return {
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
    findLatestByType: vi.fn().mockResolvedValue(null),
  };

  const eventRepo = {
    create: vi.fn().mockResolvedValue({ id: "event-new" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1-test-issue",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = { getPRDiff: vi.fn() };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(repoEntry()),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/repo"),
    validateWorkingDirectory: vi.fn().mockReturnValue(undefined),
    getRepoByName: vi.fn().mockReturnValue(repoEntry()),
    getDefaultRepo: vi.fn().mockReturnValue(repoEntry()),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = {
    run: vi.fn().mockResolvedValue({ overallVerdict: "approved", summary: "LGTM", findings: [] }),
  };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-test1234" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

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
    executorAgent,
    reviewerAgent,
    planReviewerAgent,
  };
}

describe("OrchestratorService.formatExecutionReportComment (via runExecution)", () => {
  function setupRunExecution(
    deps: ReturnType<typeof buildDeps>["deps"],
    runRepo: ReturnType<typeof buildDeps>["runRepo"],
    artifactRepo: ReturnType<typeof buildDeps>["artifactRepo"],
    executorAgent: ReturnType<typeof buildDeps>["executorAgent"],
    reviewerAgent: ReturnType<typeof buildDeps>["reviewerAgent"],
    report: ExecutionReport,
  ) {
    const implementingRun = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 42 });
    const readyRun = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 });
    const plan = makePlan();

    runRepo.findById.mockResolvedValueOnce(implementingRun).mockResolvedValue(aiReviewRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
      if (type === "ExecutionReport") return Promise.resolve(makeArtifact({ type, payloadJson: report }));
      if (type === "Review")
        return Promise.resolve(
          makeArtifact({ type, payloadJson: { overallVerdict: "approved", summary: "LGTM", findings: [] } }),
        );
      return Promise.resolve(null);
    });
    runRepo.update
      .mockResolvedValueOnce({ ...implementingRun, prNumber: 42 })
      .mockResolvedValueOnce({ ...aiReviewRun, reviewerRuntime: "codex" });
    runRepo.updateState.mockResolvedValueOnce(aiReviewRun).mockResolvedValueOnce(readyRun);
    executorAgent.run.mockResolvedValue({ report, prNumber: 42 });
    reviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "LGTM", findings: [] });
  }

  it("omits the 'Files changed' section entirely when no files changed", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const report = makeExecutionReport({ filesChanged: [] });
    setupRunExecution(deps, runRepo, artifactRepo, executorAgent, reviewerAgent, report);

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )![1] as string;
    expect(comment).not.toContain("Files changed");
  });

  it("collapses the file list inside a <details> block when more than 8 files changed", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    const report = makeExecutionReport({ filesChanged: manyFiles });
    setupRunExecution(deps, runRepo, artifactRepo, executorAgent, reviewerAgent, report);

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )![1] as string;
    expect(comment).toContain("<details>");
    expect(comment).toContain("Files changed (9)");
    expect(comment).toContain("src/file8.ts");
  });

  it("lists the file list inline (no <details>) when 8 or fewer files changed", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const report = makeExecutionReport({ filesChanged: ["src/a.ts", "src/b.ts"] });
    setupRunExecution(deps, runRepo, artifactRepo, executorAgent, reviewerAgent, report);

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )![1] as string;
    expect(comment).not.toContain("<details>");
    expect(comment).toContain("Files changed (2)");
  });

  it("includes a Notes section when the report has notes", async () => {
    const { deps, runRepo, artifactRepo, linearClient, executorAgent, reviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);
    const report = makeExecutionReport({ notes: ["Skipped the flaky integration test"] });
    setupRunExecution(deps, runRepo, artifactRepo, executorAgent, reviewerAgent, report);

    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Execution Report"),
    )![1] as string;
    expect(comment).toContain("### Notes");
    expect(comment).toContain("Skipped the flaky integration test");
  });
});

describe("OrchestratorService.formatPlanComment (via runPlanReview approved path)", () => {
  it("includes open questions and risks sections when the plan has them", async () => {
    const { deps, runRepo, artifactRepo, linearClient, planReviewerAgent } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    const planReviewRun = makeRun({ state: RunState.PlanReview, planVersion: 1 });
    const awaitingApprovalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const plan = makePlan({
      openQuestions: [{ id: "q1", question: "Non-blocking: cache TTL?", requiredForExecution: false }],
      risks: ["Third-party API may rate-limit under load"],
    });

    runRepo.findById.mockResolvedValue(planReviewRun);
    runRepo.updateState.mockResolvedValue(awaitingApprovalRun);
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan })) : Promise.resolve(null),
    );
    planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });

    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("AI Plan"),
    )![1] as string;
    expect(comment).toContain("Open Questions");
    expect(comment).toContain("cache TTL?");
    expect(comment).toContain("Risks");
    expect(comment).toContain("rate-limit under load");
  });
});
