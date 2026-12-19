import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.AwaitingPlanApproval,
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
    postRemediationResolutions: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn(),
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
    planReviewerAgent,
  };
}

describe("OrchestratorService.runManualPlanRevision", () => {
  it("throws when there is no plan artifact", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockResolvedValue(null);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(/No plan artifact/);
  });

  describe("approved verdict", () => {
    it("transitions to AwaitingPlanApproval and does not call runPlanRevision", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, planReviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      const plan = makePlan();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview })) // RE_REVIEW_REQUESTED
        .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval })); // PLAN_REVIEW_APPROVED
      artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ payloadJson: plan }));
      planReviewerAgent.run.mockResolvedValue({
        overallVerdict: "approved",
        summary: "Looks good",
        findings: [],
      });

      const revisionSpy = vi.spyOn(svc, "runPlanRevision");

      const result = await svc.runManualPlanRevision("run-1", { note: "sanity check" });

      expect(revisionSpy).not.toHaveBeenCalled();
      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain("PLAN_REVIEW_APPROVED");
      expect(eventTypes).not.toContain("PLAN_REVIEW_CHANGES_REQUESTED");
      expect(result.state).toBe(RunState.AwaitingPlanApproval);
    });
  });

  describe("changes_requested verdict", () => {
    it("transitions to PlanRevision and delegates to runPlanRevision with the note", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, planReviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      const plan = makePlan();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview })) // RE_REVIEW_REQUESTED
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanRevision })); // PLAN_REVIEW_CHANGES_REQUESTED
      artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ payloadJson: plan }));
      planReviewerAgent.run.mockResolvedValue({
        overallVerdict: "changes_requested",
        summary: "Needs work",
        findings: [
          {
            id: "f1",
            severity: "important",
            type: "gap",
            title: "Missing step",
            details: "Add a migration step",
          },
        ],
      });

      const revisedRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
      const revisionSpy = vi.spyOn(svc, "runPlanRevision").mockResolvedValue(revisedRun);

      const result = await svc.runManualPlanRevision("run-1", { note: "please tighten scope" });

      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).toContain("PLAN_REVIEW_CHANGES_REQUESTED");
      expect(eventTypes).not.toContain("PLAN_REVIEW_APPROVED");

      expect(revisionSpy).toHaveBeenCalledWith("run-1", { note: "please tighten scope" });
      expect(result).toBe(revisedRun);
    });

    it("delegates to runPlanRevision with no opts when no note is given", async () => {
      const { deps, runRepo, artifactRepo, planReviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      const plan = makePlan();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanRevision }));
      artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ payloadJson: plan }));
      planReviewerAgent.run.mockResolvedValue({
        overallVerdict: "changes_requested",
        summary: "Needs work",
        findings: [],
      });

      const revisionSpy = vi
        .spyOn(svc, "runPlanRevision")
        .mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

      await svc.runManualPlanRevision("run-1");

      expect(revisionSpy).toHaveBeenCalledWith("run-1", undefined);
    });
  });

  describe("event payload for RE_REVIEW_REQUESTED", () => {
    it("records trigger 'revise' with the note when provided", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, planReviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      const plan = makePlan();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
        .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }));
      artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ payloadJson: plan }));
      planReviewerAgent.run.mockResolvedValue({
        overallVerdict: "approved",
        summary: "OK",
        findings: [],
      });

      await svc.runManualPlanRevision("run-1", { note: "double-check auth" });

      const reReviewEvent = eventRepo.create.mock.calls.find(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === "RE_REVIEW_REQUESTED",
      );
      expect((reReviewEvent![0] as { payloadJson: Record<string, unknown> }).payloadJson).toMatchObject(
        { trigger: "revise", note: "double-check auth" },
      );
    });

    it("records trigger 'revise' with no note property when opts is omitted", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, planReviewerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun();
      const plan = makePlan();
      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
        .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }));
      artifactRepo.findLatestByType.mockResolvedValue(makeArtifact({ payloadJson: plan }));
      planReviewerAgent.run.mockResolvedValue({
        overallVerdict: "approved",
        summary: "OK",
        findings: [],
      });

      await svc.runManualPlanRevision("run-1");

      const reReviewEvent = eventRepo.create.mock.calls.find(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === "RE_REVIEW_REQUESTED",
      );
      expect(
        (reReviewEvent![0] as { payloadJson: Record<string, unknown> }).payloadJson,
      ).toMatchObject({ trigger: "revise" });
      expect(
        (reReviewEvent![0] as { payloadJson: Record<string, unknown> }).payloadJson,
      ).not.toHaveProperty("note");
    });
  });
});
