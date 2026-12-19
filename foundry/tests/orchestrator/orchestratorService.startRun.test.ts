import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run, Artifact, SkillDocument } from "../../src/domain/types.js";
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
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/repo/test-repo",
    latestArtifactVersion: 0,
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
  state: "Todo",
  labels: [],
  priority: 1,
  url: "https://linear.app/x/issue/ENG-1",
};

interface Store {
  run: Run | null;
  artifacts: Artifact[];
}

function buildDeps(store: Store, overrides: Record<string, unknown> = {}) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve(store.run)),
    findActiveByIssueId: vi.fn().mockResolvedValue(null),
    findAll: vi.fn(),
    create: vi.fn().mockImplementation((data: Partial<Run>) => {
      store.run = makeRun({ ...data, id: "run-1", state: RunState.Todo });
      return Promise.resolve(store.run);
    }),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, newState: RunState) => {
      store.run = { ...(store.run as Run), state: newState };
      return Promise.resolve(store.run);
    }),
    update: vi.fn().mockImplementation((_id: string, patch: Partial<Run>) => {
      store.run = { ...(store.run as Run), ...patch };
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

  const githubClient = {
    getPRDiff: vi.fn(),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(REPO_ENTRY),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/repo/test-repo"),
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
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/repo/test-repo/.worktrees/run-1", branchName: "ai/run-1" }),
    assertBranch: vi.fn(),
    commitAndPush: vi.fn(),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/repo/test-repo"),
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
    eventRepo,
    linearClient,
    gitService,
    dashboardEmitter,
    plannerAgent,
  };
}

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without creating a new one", async () => {
    const existingRun = makeRun({ id: "run-existing", state: RunState.Planning });
    const store: Store = { run: existingRun, artifacts: [] };
    const { deps, runRepo, linearClient } = buildDeps(store);
    runRepo.findActiveByIssueId.mockResolvedValue(existingRun);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result).toBe(existingRun);
    expect(linearClient.getIssue).not.toHaveBeenCalled();
    expect(runRepo.create).not.toHaveBeenCalled();
  });

  it("creates a run, sets up the worktree, and chains into plan review when planning yields no blocking questions", async () => {
    const store: Store = { run: null, artifacts: [] };
    const { deps, runRepo, eventRepo, artifactRepo, linearClient, gitService, dashboardEmitter, plannerAgent } =
      buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    plannerAgent.run.mockResolvedValue(makePlan({ openQuestions: [] }));
    const finalRun = makeRun({ state: RunState.AwaitingPlanApproval });
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(finalRun);

    const result = await svc.startRun("LIN-1");

    expect(result).toBe(finalRun);
    expect(gitService.setupRunWorktree).toHaveBeenCalledWith(
      "/repo/test-repo",
      "run-1",
      REPO_ENTRY.defaultBranch,
      LINEAR_ISSUE.branchName,
    );
    expect(dashboardEmitter.emitRunCreated).toHaveBeenCalledWith("run-1", "LIN-1", "test-repo");

    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).toEqual([RunEvent.RUN_REQUESTED, RunEvent.PLAN_CREATED]);

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining(LINEAR_ISSUE.title),
    );
    expect(artifactRepo.create).toHaveBeenCalledWith(expect.objectContaining({ type: "TaskBundle" }));
    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ issue: expect.objectContaining({ id: "LIN-1" }) }),
      "run-1",
      { priorSkills: [] },
    );
    expect(runPlanReviewSpy).toHaveBeenCalledWith("run-1");
    expect(runRepo.update).toHaveBeenCalledWith("run-1", expect.objectContaining({ planVersion: 1 }));
  });

  it("throws a PolicyViolationError and never starts planning when the created run is not in a plannable state", async () => {
    const store: Store = { run: null, artifacts: [] };
    const { deps, runRepo, eventRepo, plannerAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    runRepo.create.mockImplementation((data: Partial<Run>) => {
      store.run = makeRun({ ...data, id: "run-1", state: RunState.AIBlocked });
      return Promise.resolve(store.run);
    });

    let caught: PolicyViolationError | undefined;
    try {
      await svc.startRun("LIN-1");
    } catch (err) {
      caught = err as PolicyViolationError;
    }

    expect(caught).toBeInstanceOf(PolicyViolationError);
    expect(caught?.rule).toBe("plan_requires_todo_or_planning_state");
    expect(plannerAgent.run).not.toHaveBeenCalled();
    expect(eventRepo.create).not.toHaveBeenCalled();
  });

  it("pauses for human clarification when the plan has blocking open questions, without calling runPlanReview", async () => {
    const store: Store = { run: null, artifacts: [] };
    const { deps, eventRepo, plannerAgent } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    plannerAgent.run.mockResolvedValue(
      makePlan({
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun());

    const result = await svc.startRun("LIN-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(runPlanReviewSpy).not.toHaveBeenCalled();

    const clarificationEvent = eventRepo.create.mock.calls
      .map((c: unknown[]) => c[0] as { eventType: string; payloadJson?: { blockingQuestions?: unknown[] } })
      .find((c) => c.eventType === RunEvent.NEEDS_HUMAN_CLARIFICATION);
    expect(clarificationEvent?.payloadJson?.blockingQuestions).toEqual([{ id: "q1", question: "Which env?" }]);
  });

  it("injects prior skills from the agent skill repository into the planner when configured", async () => {
    const store: Store = { run: null, artifacts: [] };
    const skills: SkillDocument[] = [
      {
        id: "skill-1",
        repoSlug: "test-repo",
        name: "Deploy runbook",
        description: "How to deploy",
        taskCategory: "deploy",
        skillMarkdown: "# Deploy",
        utilityScore: 1,
        lastUsedAt: new Date(),
      },
    ];
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue(skills),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, eventRepo, plannerAgent } = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    plannerAgent.run.mockResolvedValue(makePlan({ openQuestions: [] }));
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    await svc.startRun("LIN-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith("test-repo", expect.any(String), expect.any(Number));
    expect(plannerAgent.run).toHaveBeenCalledWith(expect.anything(), "run-1", { priorSkills: skills });
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-1"] } }),
    );
  });
});
