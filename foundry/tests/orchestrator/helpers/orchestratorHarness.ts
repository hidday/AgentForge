import { vi } from "vitest";
import { RunState } from "../../../src/domain/runState.js";
import type { Run, Artifact, ArtifactType, RunEventRecord, HumanAnswer } from "../../../src/domain/types.js";
import type { Plan } from "../../../src/schemas/plan.js";
import type { PlanReview } from "../../../src/schemas/planReview.js";
import type { PlanRevision } from "../../../src/schemas/planRevision.js";
import type { TaskBundle } from "../../../src/schemas/taskBundle.js";
import type { ExecutionReport } from "../../../src/schemas/executionReport.js";
import type { Review } from "../../../src/schemas/review.js";
import type { Remediation } from "../../../src/schemas/remediation.js";

/**
 * Shared, non-brittle test harness for OrchestratorService specs.
 *
 * Unlike call-ordered `mockResolvedValueOnce` chains, this harness keeps a
 * single in-memory "run" record and per-type artifact lists that the mocked
 * repositories read from and write to, mirroring how the real Prisma-backed
 * repositories behave. Tests can mutate the returned `state` accessors
 * directly to set up preconditions, then assert on calls or on the final
 * run/artifact/event state after invoking an OrchestratorService method.
 */

export function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "Some description",
    linearIssueTitle: "Some issue",
    linearIssueUrl: "https://linear.app/team/issue/ENG-1",
    repo: "acme/widget",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 0,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

export function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "Implement the thing",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run the test suite",
    confidence: 0.9,
    ...overrides,
  };
}

export function makeTaskBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: {
      id: "LIN-1",
      title: "Some issue",
      description: "Some description",
      labels: [],
      priority: 2,
    },
    repo: {
      name: "acme/widget",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/tmp/run-1",
      allowedPaths: ["src/"],
      protectedPaths: [],
    },
    constraints: {
      requiredChecks: ["lint"],
      maxFilesChanged: 10,
      maxDiffLines: 1000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: ["All checks pass"],
    ...overrides,
  };
}

export function makePlanReview(overrides: Partial<PlanReview> = {}): PlanReview {
  return {
    reviewId: "plan-review-1",
    summary: "Plan looks solid",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

export function makePlanRevision(overrides: Partial<PlanRevision> = {}): PlanRevision {
  return {
    originalPlanVersion: 1,
    revisedPlanVersion: 2,
    reviewId: "plan-review-1",
    dispositions: [],
    ...overrides,
  };
}

export function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "all green" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "solid implementation",
    ...overrides,
  };
}

export function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "review-1",
    summary: "Looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

export function makeRemediation(overrides: Partial<Remediation> = {}): Remediation {
  return {
    reviewId: "review-1",
    resolution: [],
    readyForHumanReview: true,
    executionReport: makeExecutionReport({ executionVersion: 2 }),
    ...overrides,
  };
}

const DEFAULT_REPO_ENTRY = {
  name: "acme/widget",
  defaultBranch: "main",
  workingBranch: "ai/run-1",
  repoPath: "/tmp/run-1",
  allowedPaths: ["src/"],
  protectedPaths: [],
  constraints: {
    requiredChecks: ["lint"],
    maxFilesChanged: 10,
    maxDiffLines: 1000,
    forbiddenPatterns: [],
    mustNotTouch: [],
  },
};

const DEFAULT_ISSUE = {
  id: "LIN-1",
  title: "Some issue",
  description: "Some description",
  branchName: "ai/lin-1",
  labels: [] as string[],
  priority: 2,
  project: "proj-1",
  cycle: undefined as string | undefined,
};

export interface Harness {
  deps: Record<string, unknown>;
  getRun: () => Run;
  setRun: (patch: Partial<Run>) => Run;
  addArtifact: <T extends ArtifactType>(type: T, payloadJson: unknown, version?: number) => Artifact;
  getArtifacts: (type: ArtifactType) => Artifact[];
  getEvents: () => RunEventRecord[];
  runRepo: Record<string, ReturnType<typeof vi.fn>>;
  artifactRepo: Record<string, ReturnType<typeof vi.fn>>;
  eventRepo: Record<string, ReturnType<typeof vi.fn>>;
  linearClient: Record<string, ReturnType<typeof vi.fn>>;
  githubClient: Record<string, ReturnType<typeof vi.fn>>;
  gitService: Record<string, ReturnType<typeof vi.fn>>;
  repoRegistry: Record<string, ReturnType<typeof vi.fn>>;
  linearSync: Record<string, ReturnType<typeof vi.fn>>;
  githubSync: Record<string, ReturnType<typeof vi.fn>>;
  plannerAgent: Record<string, ReturnType<typeof vi.fn>>;
  planReviewerAgent: Record<string, ReturnType<typeof vi.fn>>;
  planReviserAgent: Record<string, ReturnType<typeof vi.fn>>;
  executorAgent: Record<string, ReturnType<typeof vi.fn>>;
  reviewerAgent: Record<string, ReturnType<typeof vi.fn>>;
  remediationAgent: Record<string, ReturnType<typeof vi.fn>>;
  distillationAgent: Record<string, ReturnType<typeof vi.fn>>;
  answerResearcherAgent: Record<string, ReturnType<typeof vi.fn>>;
  agentSkillRepo: Record<string, ReturnType<typeof vi.fn>>;
  logger: Record<string, ReturnType<typeof vi.fn>>;
  dashboardEmitter: Record<string, ReturnType<typeof vi.fn>>;
}

export function createHarness(initialRun: Partial<Run> = {}): Harness {
  let run: Run = makeRun(initialRun);
  const artifacts = new Map<ArtifactType, Artifact[]>();
  const events: RunEventRecord[] = [];

  function getRun(): Run {
    return run;
  }
  function setRun(patch: Partial<Run>): Run {
    run = { ...run, ...patch };
    return run;
  }
  function getArtifacts(type: ArtifactType): Artifact[] {
    return artifacts.get(type) ?? [];
  }
  function addArtifact<T extends ArtifactType>(
    type: T,
    payloadJson: unknown,
    version = (artifacts.get(type)?.length ?? 0) + 1,
  ): Artifact {
    const list = artifacts.get(type) ?? [];
    const artifact: Artifact = {
      id: `art-${type}-${list.length + 1}`,
      runId: run.id,
      type,
      version,
      payloadJson,
      rawText: JSON.stringify(payloadJson ?? {}),
      createdAt: new Date(),
    };
    list.push(artifact);
    artifacts.set(type, list);
    return artifact;
  }
  function getEvents(): RunEventRecord[] {
    return events;
  }

  const runRepo = {
    findById: vi.fn(async () => run),
    findActiveByIssueId: vi.fn(async () => null),
    findAll: vi.fn(async () => [run]),
    create: vi.fn(
      async (data: Partial<Run>) =>
        (run = {
          ...run,
          ...data,
          state: RunState.Todo,
          planVersion: 0,
          approvedPlanVersion: null,
        }),
    ),
    findByIssueId: vi.fn(async () => run),
    findRunsNeedingLinearBackfill: vi.fn(async () => []),
    updateState: vi.fn(async (_id: string, state: RunState) => setRun({ state })),
    update: vi.fn(async (_id: string, data: Partial<Run>) => setRun(data)),
  };

  const artifactRepo = {
    create: vi.fn(
      async (params: { type: ArtifactType; version: number; payloadJson: unknown }) =>
        addArtifact(params.type, params.payloadJson, params.version),
    ),
    findByRunId: vi.fn(async () => [...artifacts.values()].flat()),
    findLatestByType: vi.fn(async (_runId: string, type: ArtifactType) => {
      const list = artifacts.get(type);
      return list && list.length > 0 ? list[list.length - 1] : null;
    }),
  };

  const eventRepo = {
    create: vi.fn(
      async (params: { runId: string; eventType: string; source: string; payloadJson?: unknown }) => {
        const evt: RunEventRecord = {
          id: `evt-${events.length + 1}`,
          runId: params.runId,
          eventType: params.eventType,
          source: params.source,
          payloadJson: params.payloadJson ?? {},
          createdAt: new Date(),
        };
        events.push(evt);
        return evt;
      },
    ),
    findByRunId: vi.fn(async () => events),
  };

  const linearClient = {
    getIssue: vi.fn(async () => ({ ...DEFAULT_ISSUE })),
    postComment: vi.fn(async () => undefined),
    getRelatedContext: vi.fn(async () => ({ blockers: [] })),
  };

  const githubClient = {
    getPRDiff: vi.fn(async () => "diff --git a/a.ts b/a.ts"),
    getDefaultBranch: vi.fn(async () => DEFAULT_REPO_ENTRY.defaultBranch),
  };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/run-1/worktree", branchName: "ai/run-1" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn(() => run.workingDirectory),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn(() => ({ ...DEFAULT_REPO_ENTRY })),
    resolveWorkingDirectory: vi.fn(() => "/tmp/run-1"),
    validateWorkingDirectory: vi.fn(() => undefined),
    getRepoByName: vi.fn(() => ({ ...DEFAULT_REPO_ENTRY })),
    getDefaultRepo: vi.fn(() => ({ ...DEFAULT_REPO_ENTRY })),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  // The real agent classes persist their own artifacts (Plan, PlanReview,
  // ExecutionReport, Review, Remediation, ...) as a side effect of `run()`.
  // Since the agents themselves are mocked out here, these default mocks
  // replicate that persistence so OrchestratorService methods that read the
  // artifact back (e.g. runPlanReview reading the Plan artifact) behave the
  // same as they would against the real agents.
  const plannerAgent = {
    run: vi.fn(async (..._args: unknown[]) => {
      const plan = makePlan();
      addArtifact("Plan", plan, plan.planVersion);
      return plan;
    }),
  };
  const planReviewerAgent = {
    run: vi.fn(async (..._args: unknown[]) => {
      const review = makePlanReview();
      addArtifact("PlanReview", review);
      return review;
    }),
  };
  const planReviserAgent = {
    run: vi.fn(async (..._args: unknown[]) => {
      const revision = makePlanRevision();
      const revisedPlan = makePlan({ planVersion: 2 });
      addArtifact("PlanRevision", revision);
      addArtifact("Plan", revisedPlan, revisedPlan.planVersion);
      return { revision, revisedPlan };
    }),
  };
  const executorAgent = {
    run: vi.fn(async (..._args: unknown[]) => {
      const report = makeExecutionReport();
      addArtifact("ExecutionReport", report, report.executionVersion);
      return { report, prNumber: 42 };
    }),
  };
  const reviewerAgent = {
    run: vi.fn(async (..._args: unknown[]) => {
      const review = makeReview();
      addArtifact("Review", review);
      return review;
    }),
  };
  const remediationAgent = {
    run: vi.fn(async (..._args: unknown[]) => {
      const remediation = makeRemediation();
      addArtifact(
        "ExecutionReport",
        remediation.executionReport,
        remediation.executionReport.executionVersion,
      );
      addArtifact("Remediation", remediation);
      return remediation;
    }),
  };
  const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
  const answerResearcherAgent = {
    run: vi.fn(async () => ({
      summary: "Researched",
      answers: [] as { questionId: string; question: string; answer: string; confidence: string }[],
      completedAt: new Date().toISOString(),
    })),
  };
  const agentSkillRepo = {
    findTopKByRelevance: vi.fn(async () => []),
    incrementSuccess: vi.fn(async (id: string) => ({ id, utilityScore: 0.6 })),
    incrementFailure: vi.fn(async (id: string) => ({ id, utilityScore: 0.3 })),
    archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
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
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    executorAgent,
    reviewerAgent,
    remediationAgent,
    logger,
    dashboardEmitter,
    agentSkillRepo,
    distillationAgent,
    answerResearcherAgent,
  };

  return {
    deps,
    getRun,
    setRun,
    addArtifact,
    getArtifacts,
    getEvents,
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
    distillationAgent,
    answerResearcherAgent,
    agentSkillRepo,
    logger,
    dashboardEmitter,
  };
}

export type { HumanAnswer };
