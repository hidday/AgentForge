import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.Planning,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/repo/test-repo",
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

const REPO_ENTRY = {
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

const LINEAR_ISSUE = {
  id: "LIN-1",
  identifier: "ENG-1",
  title: "Fix the thing",
  description: "Description",
  branchName: "ai/eng-1-fix-the-thing",
  state: "Planning",
  labels: [],
  priority: 1,
};

interface Store {
  run: Run;
  artifacts: Artifact[];
}

function buildDeps(store: Store, overrides: Record<string, unknown> = {}) {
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
    update: vi.fn().mockImplementation((_id: string, patch: Partial<Run>) => {
      store.run = { ...store.run, ...patch };
      return Promise.resolve(store.run);
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params.type, params.version, params.payloadJson);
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
    create: vi.fn().mockResolvedValue({ id: "event-new" }),
    findByRunId: vi.fn().mockResolvedValue([]),
  };

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue(LINEAR_ISSUE),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn().mockResolvedValue("main") };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(REPO_ENTRY),
    getDefaultRepo: vi.fn().mockReturnValue(REPO_ENTRY),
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
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/repo/test-repo"),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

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
      ...overrides,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    plannerAgent,
  };
}

describe("OrchestratorService.runPlanning", () => {
  it("throws when the run does not exist", async () => {
    const store: Store = { run: makeRun(), artifacts: [] };
    const { deps, runRepo } = buildDeps(store);
    runRepo.findById.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanning("missing-run")).rejects.toThrow("Run not found: missing-run");
  });

  it("re-plans with the accumulated prior context (previous plan, rejection feedback, human and researched answers, plan review findings)", async () => {
    const store: Store = {
      run: makeRun({ planVersion: 2 }),
      artifacts: [
        asArtifact("RejectionContext", 2, { planVersion: 2, feedback: "fix the approach", source: "api", mode: "iterate" }),
        asArtifact("Plan", 2, makePlan({ planVersion: 2 })),
        asArtifact("HumanAnswers", 1, { answers: [{ questionId: "q1", answer: "yes" }] }),
        asArtifact("ResearchedAnswers", 1, {
          summary: "done",
          answers: [{ questionId: "q2", question: "Which?", answer: "A", confidence: "high" }],
          completedAt: new Date().toISOString(),
        }),
        asArtifact("PlanReview", 1, {
          summary: "needs work",
          findings: [{ id: "f1", severity: "important", title: "Issue", details: "detail" }],
        }),
      ],
    };
    const { deps, plannerAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3, openQuestions: [] }));
    const finalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 3 });
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(finalRun);

    const result = await svc.runPlanning("run-1");

    expect(result).toBe(finalRun);
    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ issue: expect.objectContaining({ id: "LIN-1" }) }),
      "run-1",
      {
        planVersionOverride: 3,
        previousPlan: expect.objectContaining({ planVersion: 2 }),
        humanFeedback: { planVersion: 2, feedback: "fix the approach" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [{ questionId: "q2", question: "Which?", answer: "A", confidence: "high" }],
        planReviewFindings: {
          summary: "needs work",
          findings: [{ id: "f1", severity: "important", title: "Issue", details: "detail" }],
        },
      },
    );
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
  });

  it("omits optional planner context fields when no prior artifacts exist", async () => {
    const store: Store = { run: makeRun({ planVersion: 1 }), artifacts: [] };
    const { deps, plannerAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    await svc.runPlanning("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(expect.anything(), "run-1", { planVersionOverride: 2 });
  });

  it("pauses for human clarification when the re-plan still has blocking questions", async () => {
    const store: Store = { run: makeRun({ planVersion: 1 }), artifacts: [] };
    const { deps, eventRepo, plannerAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Still unclear?", requiredForExecution: true }],
      }),
    );
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    const result = await svc.runPlanning("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).toEqual([RunEvent.PLAN_CREATED, RunEvent.NEEDS_HUMAN_CLARIFICATION]);
  });

  it("triggers the answer researcher when the plan has open questions and no prior research exists, then re-plans with its findings", async () => {
    const store: Store = { run: makeRun({ planVersion: 1 }), artifacts: [] };
    const answerResearcherAgent = {
      run: vi.fn().mockResolvedValue({
        summary: "researched",
        answers: [{ questionId: "q1", question: "Which env?", answer: "staging", confidence: "high" }],
        completedAt: new Date().toISOString(),
      }),
    };
    const { deps, eventRepo, plannerAgent } = buildDeps(store, { answerResearcherAgent });
    const svc = new OrchestratorService(deps as never);

    const firstPlan = makePlan({
      planVersion: 2,
      openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: false }],
    });
    const secondPlan = makePlan({ planVersion: 3, openQuestions: [] });
    plannerAgent.run.mockResolvedValueOnce(firstPlan).mockResolvedValueOnce(secondPlan);
    const finalRun = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 3 });
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(finalRun);

    const result = await svc.runPlanning("run-1");

    expect(result).toBe(finalRun);
    expect(answerResearcherAgent.run).toHaveBeenCalledTimes(1);
    expect(plannerAgent.run).toHaveBeenCalledTimes(2);
    expect(plannerAgent.run).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      "run-1",
      expect.objectContaining({
        planVersionOverride: 3,
        previousPlan: firstPlan,
        researchedAnswers: [{ questionId: "q1", question: "Which env?", answer: "staging", confidence: "high" }],
      }),
    );
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "RESEARCH_COMPLETED" }),
    );
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
  });
});
