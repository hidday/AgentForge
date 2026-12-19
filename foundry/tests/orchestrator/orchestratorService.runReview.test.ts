import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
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
    summary: "Implemented the feature",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "clean" },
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
    reviewId: "review-1",
    summary: "Review summary",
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
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "hidday/lin-1-test-issue",
      labels: [],
      priority: 0,
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn(),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff --git a/src/a.ts b/src/a.ts"),
    getDefaultBranch: vi.fn(),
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
    postReviewFindings: vi.fn().mockResolvedValue(new Map()),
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
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    githubSync,
    reviewerAgent,
    logger,
  };
}

/** Wires up the common artifact lookups runReview needs (Plan + ExecutionReport). */
function wireArtifacts(
  artifactRepo: ReturnType<typeof buildDeps>["artifactRepo"],
  plan: Plan,
  executionReport: ExecutionReport,
) {
  artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
    if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
    if (type === "ExecutionReport")
      return Promise.resolve(
        makeArtifact({ type: "ExecutionReport", payloadJson: executionReport }),
      );
    return Promise.resolve(null);
  });
}

describe("OrchestratorService.runReview", () => {
  describe("policy validation", () => {
    it("rejects with PolicyViolationError when run is not in AIReview state", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.Implementing }));
      wireArtifacts(artifactRepo, makePlan(), makeExecutionReport());

      await expect(svc.runReview("run-1")).rejects.toThrow(PolicyViolationError);
    });

    it("rejects with PolicyViolationError when there is no execution report", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AIReview }));
      artifactRepo.findLatestByType.mockResolvedValue(null);

      await expect(svc.runReview("run-1")).rejects.toThrow(/execution report/);
    });
  });

  describe("diff retrieval", () => {
    it("fetches the PR diff using run.repo and run.prNumber and passes it to the reviewer", async () => {
      const { deps, runRepo, artifactRepo, githubClient, reviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.AIReview, prNumber: 42, repo: "my-repo" });
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
      runRepo.update.mockResolvedValue(run);

      const plan = makePlan();
      const executionReport = makeExecutionReport();
      wireArtifacts(artifactRepo, plan, executionReport);

      reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved" }));
      vi.spyOn(svc, "markReady").mockResolvedValue(run);

      await svc.runReview("run-1");

      expect(githubClient.getPRDiff).toHaveBeenCalledWith("my-repo", 42);
      expect(reviewerAgent.run).toHaveBeenCalledWith(
        plan,
        executionReport,
        "diff --git a/src/a.ts b/src/a.ts",
        expect.objectContaining({ issue: expect.anything() }),
        "run-1",
      );
    });
  });

  describe("changes_requested verdict", () => {
    it("posts review findings to GitHub, transitions, comments, and delegates to runRemediation", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, githubSync, linearClient, reviewerAgent } =
        buildDeps();
      const svc = new OrchestratorService(deps as never);

      const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 7 });
      const addressingReviewRun = makeRun({ state: RunState.AddressingReview });

      runRepo.findById.mockResolvedValue(aiReviewRun);
      runRepo.updateState.mockResolvedValue(addressingReviewRun);
      runRepo.update.mockResolvedValue(aiReviewRun);

      wireArtifacts(artifactRepo, makePlan(), makeExecutionReport());

      const review = makeReview({
        overallVerdict: "changes_requested",
        findings: [
          {
            id: "f1",
            severity: "blocker",
            type: "bug",
            file: "src/a.ts",
            lineHint: 42,
            title: "Null deref",
            details: "Fix it",
          },
          {
            id: "f2",
            severity: "suggestion",
            type: "style",
            file: "src/b.ts",
            title: "No line hint available",
            details: "Consider refactoring",
          },
        ],
      });
      reviewerAgent.run.mockResolvedValue(review);
      githubSync.postReviewFindings.mockResolvedValue(new Map([["f1", 101]]));

      const remediatedRun = makeRun({ state: RunState.ReadyForHumanReview });
      const remediationSpy = vi
        .spyOn(svc, "runRemediation")
        .mockResolvedValue(remediatedRun);

      const result = await svc.runReview("run-1");

      expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
        "test-repo",
        7,
        review.findings,
        "changes_requested",
      );

      // Comment should include the code-review formatting.
      const codeReviewComment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
        (call: unknown[]) => typeof call[1] === "string" && (call[1] as string).includes("AI Code Review"),
      );
      expect(codeReviewComment).toBeDefined();
      expect(codeReviewComment![1]).toContain("Changes Requested");
      expect(codeReviewComment![1]).toContain("Null deref");
      // Finding with a lineHint renders "file:line"; one without renders just the file.
      expect(codeReviewComment![1]).toContain("(src/a.ts:42)");
      expect(codeReviewComment![1]).toContain("(src/b.ts)");

      // REVIEW_CHANGES_REQUESTED must have been recorded.
      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain("REVIEW_CHANGES_REQUESTED");

      // commentMap derived from the Map must be forwarded to runRemediation.
      expect(remediationSpy).toHaveBeenCalledWith("run-1", { f1: 101 });
      expect(result).toBe(remediatedRun);
    });

    it("does not post review findings when there are no findings, but still remediates", async () => {
      const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 7 });
      runRepo.findById.mockResolvedValue(aiReviewRun);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
      runRepo.update.mockResolvedValue(aiReviewRun);

      wireArtifacts(artifactRepo, makePlan(), makeExecutionReport());

      reviewerAgent.run.mockResolvedValue(
        makeReview({ overallVerdict: "changes_requested", findings: [] }),
      );

      const remediationSpy = vi
        .spyOn(svc, "runRemediation")
        .mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

      await svc.runReview("run-1");

      expect(githubSync.postReviewFindings).not.toHaveBeenCalled();
      expect(remediationSpy).toHaveBeenCalledWith("run-1", {});
    });
  });

  describe("approved verdict", () => {
    it("transitions to REVIEW_APPROVED and delegates to markReady", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, reviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 7 });
      const readyRun = makeRun({ state: RunState.ReadyForHumanReview });

      runRepo.findById.mockResolvedValue(aiReviewRun);
      runRepo.updateState.mockResolvedValue(readyRun);
      runRepo.update.mockResolvedValue(aiReviewRun);

      wireArtifacts(artifactRepo, makePlan(), makeExecutionReport());
      reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved" }));

      const markReadySpy = vi.spyOn(svc, "markReady").mockResolvedValue(readyRun);

      const result = await svc.runReview("run-1");

      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain("REVIEW_APPROVED");
      expect(markReadySpy).toHaveBeenCalledWith("run-1");
      // The returned run is the REVIEW_APPROVED-transitioned run, not markReady's return value.
      expect(result.state).toBe(RunState.ReadyForHumanReview);
    });

    it("still posts review findings (e.g. suggestions) even when the verdict is approved", async () => {
      const { deps, runRepo, artifactRepo, githubSync, reviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const aiReviewRun = makeRun({ state: RunState.AIReview, prNumber: 9 });
      runRepo.findById.mockResolvedValue(aiReviewRun);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
      runRepo.update.mockResolvedValue(aiReviewRun);

      wireArtifacts(artifactRepo, makePlan(), makeExecutionReport());
      reviewerAgent.run.mockResolvedValue(
        makeReview({
          overallVerdict: "approved",
          findings: [
            {
              id: "f1",
              severity: "nit",
              type: "style",
              file: "src/a.ts",
              title: "Minor style nit",
              details: "Consider renaming",
            },
          ],
        }),
      );

      vi.spyOn(svc, "markReady").mockResolvedValue(aiReviewRun);

      await svc.runReview("run-1");

      expect(githubSync.postReviewFindings).toHaveBeenCalledWith(
        "test-repo",
        9,
        expect.arrayContaining([expect.objectContaining({ id: "f1" })]),
        "approved",
      );
    });
  });

  describe("reviewer runtime tracking", () => {
    it("records reviewerRuntime as codex", async () => {
      const { deps, runRepo, artifactRepo, reviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const aiReviewRun = makeRun({ state: RunState.AIReview });
      runRepo.findById.mockResolvedValue(aiReviewRun);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));
      runRepo.update.mockResolvedValue(aiReviewRun);

      wireArtifacts(artifactRepo, makePlan(), makeExecutionReport());
      reviewerAgent.run.mockResolvedValue(makeReview({ overallVerdict: "approved" }));
      vi.spyOn(svc, "markReady").mockResolvedValue(aiReviewRun);

      await svc.runReview("run-1");

      expect(runRepo.update).toHaveBeenCalledWith("run-1", { reviewerRuntime: "codex" });
    });
  });
});
