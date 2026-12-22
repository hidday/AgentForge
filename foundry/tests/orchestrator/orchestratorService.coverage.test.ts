import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import {
  PolicyViolationError,
  PolicyError,
  ValidationError,
  AgentTimeoutError,
} from "../../src/utils/errors.js";
import type { Run, ArtifactType } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

// ---------------------------------------------------------------------------
// Shared factories. These intentionally mirror the conventions already used
// in orchestratorService.relatedContext.test.ts / rejectPlan.test.ts etc:
// stateful mock repos (so a long chain of transitionAndRecord calls naturally
// advances `run.state` without hand-chaining mockResolvedValueOnce), and an
// artifact "store" keyed by ArtifactType so findLatestByType reflects whatever
// artifacts a scenario pre-seeds (standing in for artifacts a real sub-agent
// would have persisted).
// ---------------------------------------------------------------------------

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "Some description",
    linearIssueTitle: "Add a feature",
    linearIssueUrl: "https://linear.app/team/issue/ENG-1",
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/work",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "Do the thing",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
    testPlan: "run tests",
    confidence: 0.9,
    ...overrides,
  };
}

function makeIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "LIN-1",
    identifier: "ENG-1",
    title: "Add a feature",
    description: "Some description",
    branchName: "ai/lin-1",
    state: "Todo",
    labels: [] as string[],
    priority: 2,
    project: "proj",
    team: "ENG",
    url: "https://linear.app/team/issue/ENG-1",
    ...overrides,
  };
}

function makeRepoEntry(overrides: Record<string, unknown> = {}) {
  return {
    name: "test-repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [] as string[],
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 50,
      maxDiffLines: 2000,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    ...overrides,
  };
}

function makeArtifactRepo(initial: Partial<Record<ArtifactType, unknown>> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));
  return {
    create: vi
      .fn()
      .mockImplementation(
        ({ type, version, payloadJson }: { type: string; version: number; payloadJson: unknown }) => {
          store.set(type, payloadJson);
          return Promise.resolve({
            id: `artifact-${type}`,
            runId: "run-1",
            type,
            version,
            payloadJson,
            rawText: "{}",
            createdAt: new Date(),
          });
        },
      ),
    findByRunId: vi.fn().mockResolvedValue([]),
    findLatestByType: vi.fn().mockImplementation((_runId: string, type: string) => {
      const payload = store.get(type);
      if (payload === undefined) return Promise.resolve(null);
      return Promise.resolve({
        id: `artifact-${type}`,
        runId: "run-1",
        type,
        version: 1,
        payloadJson: payload,
        rawText: "{}",
        createdAt: new Date(),
      });
    }),
    __store: store,
  };
}

function makeEventRepo(
  initial: { eventType: string; createdAt?: Date; source?: string; payloadJson?: unknown }[] = [],
) {
  const events = initial.map((e, i) => ({
    id: `evt-seed-${i}`,
    runId: "run-1",
    source: "test",
    payloadJson: {},
    createdAt: new Date(),
    ...e,
  }));
  return {
    create: vi.fn().mockImplementation((e: Record<string, unknown>) => {
      const rec = { id: `evt-${events.length}`, createdAt: new Date(), ...e };
      events.push(rec as (typeof events)[number]);
      return Promise.resolve(rec);
    }),
    findByRunId: vi.fn().mockImplementation(() => Promise.resolve([...events])),
  };
}

function makeRunRepo(initial: Run) {
  let current: Run = { ...initial };
  return {
    findById: vi.fn().mockImplementation(() => Promise.resolve({ ...current })),
    findActiveByIssueId: vi.fn().mockResolvedValue(null),
    findAll: vi.fn(),
    findByIssueId: vi.fn(),
    create: vi.fn().mockImplementation((params: Record<string, unknown>) => {
      current = { ...current, ...params } as Run;
      return Promise.resolve({ ...current });
    }),
    update: vi.fn().mockImplementation((_id: string, patch: Record<string, unknown>) => {
      current = { ...current, ...patch } as Run;
      return Promise.resolve({ ...current });
    }),
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) => {
      current = { ...current, state };
      return Promise.resolve({ ...current });
    }),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function buildDeps(run: Run, artifacts: Partial<Record<ArtifactType, unknown>> = {}) {
  const runRepo = makeRunRepo(run);
  const artifactRepo = makeArtifactRepo(artifacts);
  const eventRepo = makeEventRepo();
  const logger = makeLogger();

  const repoEntry = makeRepoEntry();

  const linearClient = {
    getIssue: vi.fn().mockResolvedValue(makeIssue()),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff --git a/x b/x"),
    getDefaultBranch: vi.fn().mockResolvedValue(repoEntry.defaultBranch),
  };

  const gitService = {
    setupRunWorktree: vi
      .fn()
      .mockResolvedValue({ worktreePath: "/tmp/worktree", branchName: "ai/run-1" }),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue(run.workingDirectory),
  };

  const repoRegistry = {
    resolveForIssue: vi.fn().mockReturnValue(repoEntry),
    resolveWorkingDirectory: vi.fn().mockReturnValue("/tmp/work"),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(repoEntry),
    getDefaultRepo: vi.fn().mockReturnValue(repoEntry),
  };

  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn().mockResolvedValue(new Map<string, number>()),
    postRemediationResolutions: vi.fn().mockResolvedValue(undefined),
    postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined),
  };

  const plannerAgent = { run: vi.fn().mockResolvedValue(makePlan()) };
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({
      reviewId: "plan-rev-1",
      overallVerdict: "approved",
      summary: "Looks good",
      findings: [],
    }),
  };
  const planReviserAgent = {
    run: vi.fn().mockResolvedValue({
      revision: { dispositions: [] },
      revisedPlan: makePlan({ planVersion: run.planVersion + 1 }),
    }),
  };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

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
  };

  return {
    deps,
    runRepo,
    artifactRepo,
    eventRepo,
    logger,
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
    dashboardEmitter,
    repoEntry,
  };
}

// ---------------------------------------------------------------------------

describe("OrchestratorService getters", () => {
  it("expose the injected repositories and linear client verbatim", () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    expect(svc.getRunRepo()).toBe(deps.runRepo);
    expect(svc.getArtifactRepo()).toBe(deps.artifactRepo);
    expect(svc.getEventRepo()).toBe(deps.eventRepo);
    expect(svc.getLinearClient()).toBe(deps.linearClient);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });

  it("getAgentSkillRepo returns the injected repo when provided", () => {
    const { deps } = buildDeps(makeRun());
    const agentSkillRepo = { findTopKByRelevance: vi.fn() };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);
    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
  });
});

describe("handleLinearWebhook / handleCommand dispatch", () => {
  it("issue.created and issue.updated are no-ops that do not invoke handleCommand", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "issue.created", issueId: "LIN-1" });
    await svc.handleLinearWebhook({ action: "issue.updated", issueId: "LIN-1" });

    expect(spy).not.toHaveBeenCalled();
  });

  it("comment.command with a command payload delegates to handleCommand", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand").mockResolvedValue(undefined);

    await svc.handleLinearWebhook({
      action: "comment.command",
      issueId: "LIN-1",
      command: { type: "unknown" } as never,
    });

    expect(spy).toHaveBeenCalledWith("LIN-1", { type: "unknown" });
  });

  it("comment.command without a command payload does not call handleCommand", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "handleCommand");

    await svc.handleLinearWebhook({ action: "comment.command", issueId: "LIN-1" });

    expect(spy).not.toHaveBeenCalled();
  });

  it("ai-plan and run-ai commands both delegate to startRun", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "startRun").mockResolvedValue(makeRun());

    await svc.handleCommand("LIN-1", { type: "ai-plan" } as never);
    await svc.handleCommand("LIN-1", { type: "run-ai" } as never);

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenCalledWith("LIN-1");
  });

  it("approve-plan with an active run approves the plan then runs execution", async () => {
    const run = makeRun({ id: "run-active" });
    const { deps, runRepo } = buildDeps(run);
    (runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(run);
    const svc = new OrchestratorService(deps as never);
    const approveSpy = vi.spyOn(svc, "approvePlan").mockResolvedValue(run);
    const execSpy = vi.spyOn(svc, "runExecution").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "approve-plan" } as never);

    expect(approveSpy).toHaveBeenCalledWith("run-active");
    expect(execSpy).toHaveBeenCalledWith("run-active");
  });

  it("approve-plan with no active run does nothing", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const approveSpy = vi.spyOn(svc, "approvePlan");

    await svc.handleCommand("LIN-1", { type: "approve-plan" } as never);

    expect(approveSpy).not.toHaveBeenCalled();
  });

  it("reject-plan with an active run forwards the comment body as linear-sourced feedback", async () => {
    const run = makeRun({ id: "run-active" });
    const { deps, runRepo } = buildDeps(run);
    (runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(run);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "rejectPlan").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "reject-plan", body: "needs work" } as never);

    expect(spy).toHaveBeenCalledWith("run-active", "needs work", "linear");
  });

  it("reject-plan with no active run does nothing", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "rejectPlan");

    await svc.handleCommand("LIN-1", { type: "reject-plan" } as never);

    expect(spy).not.toHaveBeenCalled();
  });

  it("re-review with an active run triggers runReview", async () => {
    const run = makeRun({ id: "run-active" });
    const { deps, runRepo } = buildDeps(run);
    (runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(run);
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "runReview").mockResolvedValue(run);

    await svc.handleCommand("LIN-1", { type: "re-review" } as never);

    expect(spy).toHaveBeenCalledWith("run-active");
  });

  it("re-review with no active run does nothing", async () => {
    const { deps } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);
    const spy = vi.spyOn(svc, "runReview");

    await svc.handleCommand("LIN-1", { type: "re-review" } as never);

    expect(spy).not.toHaveBeenCalled();
  });

  it("pause-ai transitions an active run to AIBlocked via BLOCKED", async () => {
    const run = makeRun({ id: "run-active", state: RunState.Todo });
    const { deps, runRepo } = buildDeps(run);
    (runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(run);
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "pause-ai" } as never);

    expect(runRepo.updateState).toHaveBeenCalledWith("run-active", RunState.AIBlocked);
  });

  it("resume-ai transitions a blocked run back to Todo via RESET_TO_TODO", async () => {
    const run = makeRun({ id: "run-active", state: RunState.AIBlocked });
    const { deps, runRepo } = buildDeps(run);
    (runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(run);
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "resume-ai" } as never);

    expect(runRepo.updateState).toHaveBeenCalledWith("run-active", RunState.Todo);
  });

  it("an unknown command type logs a warning and does nothing else", async () => {
    const { deps, logger } = buildDeps(makeRun());
    const svc = new OrchestratorService(deps as never);

    await svc.handleCommand("LIN-1", { type: "unknown" } as never);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ issueId: "LIN-1" }),
      "Unknown command received",
    );
  });
});

describe("OrchestratorService.startRun", () => {
  it("returns the existing active run without re-fetching the issue when one already exists", async () => {
    const existing = makeRun({ id: "run-existing", state: RunState.Planning });
    const { deps, runRepo, linearClient } = buildDeps(existing);
    (runRepo.findActiveByIssueId as ReturnType<typeof vi.fn>).mockResolvedValue(existing);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result).toEqual(existing);
    expect(linearClient.getIssue).not.toHaveBeenCalled();
  });

  it("creates a run, injects prior skills, and proceeds to plan review when there are no blocking questions", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { deps, eventRepo, linearClient } = buildDeps(run, { Plan: makePlan() });
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue([
        { id: "skill-1", repoSlug: "test-repo", name: "s", description: null, taskCategory: "c", skillMarkdown: "md", utilityScore: 1, lastUsedAt: new Date() },
      ]),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    const result = await svc.startRun("LIN-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.stringContaining("Add a feature"),
      expect.any(Number),
    );
    const injectionCall = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0].eventType === "SKILL_INJECTION",
    );
    expect(injectionCall).toBeDefined();
    expect((injectionCall![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds).toEqual([
      "skill-1",
    ]);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("AI planning started"),
    );
  });

  it("pauses for human clarification when the plan has blocking open questions", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { deps, plannerAgent } = buildDeps(run);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        openQuestions: [{ id: "q1", question: "What auth scheme?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.startRun("LIN-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.runPlanning (retry planning)", () => {
  it("re-plans using every prior artifact (rejection context, previous plan, human/researched answers, plan review) and proceeds to review", async () => {
    const run = makeRun({ state: RunState.Planning, planVersion: 2 });
    const { deps, plannerAgent } = buildDeps(run, {
      RejectionContext: { planVersion: 2, feedback: "fix it", source: "api", mode: "iterate" },
      Plan: makePlan({ planVersion: 2 }),
      HumanAnswers: { answers: [{ questionId: "q1", answer: "yes" }] },
      ResearchedAnswers: {
        summary: "s",
        answers: [{ questionId: "q2", question: "q?", answer: "a", confidence: "high" }],
        completedAt: new Date().toISOString(),
      },
      PlanReview: { summary: "needs fix", findings: [{ id: "f1", severity: "important", title: "t", details: "d" }] },
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 3 }));

    const svc = new OrchestratorService(deps as never);
    const result = await svc.runPlanning(run.id);

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.any(Object),
      run.id,
      expect.objectContaining({
        planVersionOverride: 3,
        previousPlan: expect.objectContaining({ planVersion: 2 }),
        humanFeedback: { planVersion: 2, feedback: "fix it" },
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q2" })],
        planReviewFindings: expect.objectContaining({ summary: "needs fix" }),
      }),
    );
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("re-pauses for clarification when the re-plan still has blocking questions", async () => {
    const run = makeRun({ state: RunState.Planning, planVersion: 1 });
    const { deps, plannerAgent } = buildDeps(run);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanning(run.id);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.retryRun", () => {
  it("sets up a fresh worktree when the run has no branch yet, then proceeds to plan review", async () => {
    const run = makeRun({ state: RunState.Todo, branchName: null });
    const { deps, gitService, plannerAgent } = buildDeps(run, { Plan: makePlan({ planVersion: 2 }) });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.retryRun(run.id);

    expect(gitService.setupRunWorktree).toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("skips worktree setup when the run already has a branch", async () => {
    const run = makeRun({ state: RunState.Todo, branchName: "ai/run-1" });
    const { deps, gitService, plannerAgent } = buildDeps(run, { Plan: makePlan({ planVersion: 2 }) });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    await svc.retryRun(run.id);

    expect(gitService.setupRunWorktree).not.toHaveBeenCalled();
  });

  it("pauses for clarification when the retried plan has blocking questions", async () => {
    const run = makeRun({ state: RunState.Todo, branchName: "ai/run-1" });
    const { deps, plannerAgent } = buildDeps(run);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.retryRun(run.id);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService.runPlanReview", () => {
  it("throws when there is no Plan artifact for the run", async () => {
    const run = makeRun({ state: RunState.PlanReview });
    const { deps } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runPlanReview(run.id)).rejects.toThrow(/No plan artifact found/);
  });

  it("when the AI plan reviewer requests changes, formats the findings and kicks off plan revision", async () => {
    const run = makeRun({ state: RunState.PlanReview, planVersion: 2 });
    const { deps, planReviewerAgent, planReviserAgent, linearClient } = buildDeps(run, {
      Plan: makePlan({ planVersion: 2 }),
    });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      overallVerdict: "changes_requested",
      summary: "Needs more detail",
      findings: [
        { id: "f1", severity: "blocker", type: "gap", title: "Missing step", details: "d1" },
        {
          id: "f2",
          severity: "nit",
          type: "style",
          affectedStepId: "s1",
          title: "Typo",
          details: "d2",
        },
      ],
    });
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", status: "accepted", rationale: "fair point" }] },
      revisedPlan: makePlan({ planVersion: 3 }),
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanReview(run.id);

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c) =>
      (c[1] as string).includes("AI Plan Review"),
    )?.[1] as string;
    expect(comment).toContain("Changes Requested");
    expect(comment).toContain("Missing step");
    expect(comment).toContain("(step s1)");
  });
});

describe("OrchestratorService.runPlanRevision", () => {
  it("persists the revision, bumps the plan version, and posts a combined comment", async () => {
    const run = makeRun({ state: RunState.PlanRevision, planVersion: 2 });
    const { deps, planReviserAgent, linearClient } = buildDeps(run, {
      Plan: makePlan({ planVersion: 2 }),
      PlanReview: { reviewId: "pr-1", summary: "s", findings: [], overallVerdict: "changes_requested" },
    });
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", status: "rejected", rationale: "out of scope" }] },
      revisedPlan: makePlan({ planVersion: 3 }),
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runPlanRevision(run.id, { note: "please hurry" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(result.planVersion).toBe(3);
    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.any(Object),
      run.id,
      { operatorNote: "please hurry" },
    );
    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls[0]![1] as string;
    expect(comment).toContain("Revised after AI review");
    expect(comment).toContain("Plan Revision Dispositions");
    expect(comment).toContain("out of scope");
  });

  it("omits the operator note from the reviser call when none is given", async () => {
    const run = makeRun({ state: RunState.PlanRevision, planVersion: 1 });
    const { deps, planReviserAgent } = buildDeps(run, {
      Plan: makePlan(),
      PlanReview: { reviewId: "pr-1", summary: "s", findings: [], overallVerdict: "changes_requested" },
    });
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanRevision(run.id);

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      expect.any(Object),
      run.id,
      undefined,
    );
  });
});

describe("OrchestratorService.approvePlan", () => {
  it("throws when there is no Plan artifact", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const { deps } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan(run.id)).rejects.toThrow(/No plan artifact found/);
  });

  it("records the approved plan version and posts a note-inclusive comment when a note is given", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const { deps, linearClient } = buildDeps(run, { Plan: makePlan({ planVersion: 2 }) });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approvePlan(run.id, { note: "ship it" });

    expect(result.approvedPlanVersion).toBe(2);
    expect(result.state).toBe(RunState.Implementing);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("ship it"),
    );
  });

  it("posts a plain comment when no note is given", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, linearClient } = buildDeps(run, { Plan: makePlan({ planVersion: 1 }) });
    const svc = new OrchestratorService(deps as never);

    await svc.approvePlan(run.id);

    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.not.stringContaining("operator note"),
    );
  });
});

describe("OrchestratorService.runExecution", () => {
  it("recovers a stranded execution (ExecutionReport exists, EXECUTION_FINISHED never recorded) without re-running the executor", async () => {
    const run = makeRun({
      state: RunState.Implementing,
      approvedPlanVersion: 1,
      planVersion: 1,
      prNumber: 42,
    });
    const reportCreatedAt = new Date("2026-01-02T00:00:00Z");
    const { deps, executorAgent, reviewerAgent, eventRepo, artifactRepo } = buildDeps(run, {
      Plan: makePlan({ planVersion: 1 }),
      ExecutionReport: {
        executionVersion: 1,
        summary: "done",
        filesChanged: ["src/a.ts"],
        checks: { lint: { status: "pass", details: "ok" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } },
        notes: [],
        prDraftCreated: true,
        score: 0.9,
        scoreRationale: "good",
      },
      Review: { reviewId: "rev-1", summary: "s", findings: [], overallVerdict: "approved" },
    });
    // Override createdAt on the pre-seeded ExecutionReport artifact lookup.
    (artifactRepo.findLatestByType as ReturnType<typeof vi.fn>).mockImplementation(
      (_runId: string, type: string) => {
        if (type === "ExecutionReport") {
          return Promise.resolve({
            id: "artifact-ExecutionReport",
            runId: run.id,
            type,
            version: 1,
            payloadJson: artifactRepo.__store.get("ExecutionReport"),
            rawText: "{}",
            createdAt: reportCreatedAt,
          });
        }
        const payload = artifactRepo.__store.get(type);
        if (payload === undefined) return Promise.resolve(null);
        return Promise.resolve({
          id: `artifact-${type}`,
          runId: run.id,
          type,
          version: 1,
          payloadJson: payload,
          rawText: "{}",
          createdAt: new Date("2026-01-01T00:00:00Z"),
        });
      },
    );
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: run.id,
        eventType: "EXECUTION_STARTED",
        source: "orchestrator",
        payloadJson: {},
        createdAt: new Date("2026-01-01T00:00:00Z"),
      },
    ]);
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "s",
      findings: [],
      overallVerdict: "approved",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runExecution(run.id);

    expect(executorAgent.run).not.toHaveBeenCalled();
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "EXECUTION_FINISHED" }),
    );
    expect(result.state).toBe(RunState.ReadyForHumanReview);
  });

  it("runs the executor, commits a checkpoint first when a branch exists, then drives review to completion (or the first downstream policy gate)", async () => {
    const run = makeRun({
      state: RunState.Implementing,
      approvedPlanVersion: 1,
      planVersion: 1,
      branchName: "ai/run-1",
    });
    const { deps, executorAgent, reviewerAgent, gitService, linearClient } = buildDeps(run, {
      Plan: makePlan({ planVersion: 1 }),
      // Stands in for the ExecutionReport the real ExecutorAgent would persist
      // itself; runReview() re-reads it from the artifact store independently
      // of the value returned by executorAgent.run().
      ExecutionReport: {
        executionVersion: 1,
        summary: "Implemented the feature",
        filesChanged: [],
        checks: {
          lint: { status: "pass", details: "clean" },
          typecheck: { status: "pass", details: "clean" },
          tests: { status: "pass", details: "clean" },
        },
        notes: [],
        prDraftCreated: true,
        score: 0.95,
        scoreRationale: "solid",
      },
    });
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    executorAgent.run.mockResolvedValue({
      report: {
        executionVersion: 1,
        summary: "Implemented the feature",
        filesChanged: manyFiles,
        checks: {
          lint: { status: "pass", details: "clean" },
          typecheck: { status: "pass", details: "clean" },
          tests: { status: "pass", details: "clean" },
        },
        notes: ["Used library X for Y"],
        prDraftCreated: true,
        score: 0.95,
        scoreRationale: "solid",
      },
      prNumber: 7,
    });
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "Needs a fix",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "src/file0.ts", lineHint: 12, title: "Null deref", details: "fix it" },
        { id: "f2", severity: "nit", type: "style", file: "src/file1.ts", title: "Rename var", details: "minor" },
      ],
      overallVerdict: "changes_requested",
    });
    const svc = new OrchestratorService(deps as never);

    // The post-review remediation step hits markReady against a stale
    // (still changes_requested) Review artifact, since the mocked
    // remediationAgent does not itself persist an updated Review. That
    // surfaces as a PolicyViolationError -- see the findings in the report.
    await expect(svc.runExecution(run.id)).rejects.toThrow(PolicyViolationError);

    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      run.workingDirectory,
      "ai/run-1",
      expect.stringContaining("checkpoint"),
    );
    expect(executorAgent.run).toHaveBeenCalled();
    const execComment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c) =>
      (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(execComment).toContain("<details>");
    expect(execComment).toContain("### Notes");
    const reviewComment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c) =>
      (c[1] as string).includes("AI Code Review"),
    )?.[1] as string;
    expect(reviewComment).toContain("src/file0.ts:12");
    expect(reviewComment).toContain("src/file1.ts)");
  });

  it("pauses the run with BLOCKED when the executor times out, without re-throwing", async () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, planVersion: 1 });
    const { deps, executorAgent, eventRepo, logger, linearClient } = buildDeps(run, {
      Plan: makePlan({ planVersion: 1 }),
    });
    executorAgent.run.mockRejectedValue(new AgentTimeoutError("executor", 3_600_000));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runExecution(run.id);

    expect(result.state).toBe(RunState.AIBlocked);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ agent: "executor" }),
      "Executor agent timed out",
    );
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "EXECUTION_TIMEOUT" }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("timed out"),
    );
  });

  it("re-throws non-timeout executor errors", async () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, planVersion: 1 });
    const { deps, executorAgent } = buildDeps(run, { Plan: makePlan({ planVersion: 1 }) });
    executorAgent.run.mockRejectedValue(new Error("executor crashed"));
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runExecution(run.id)).rejects.toThrow("executor crashed");
  });
});

describe("OrchestratorService.rejectPlan", () => {
  it("in iterate mode (default), carries forward prior plan/answers/review context and pauses on new blocking questions", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    const { deps, plannerAgent, githubClient, logger } = buildDeps(run, {
      Plan: makePlan({ planVersion: 2 }),
      HumanAnswers: { answers: [{ questionId: "q1", answer: "yes" }] },
      ResearchedAnswers: {
        summary: "s",
        answers: [{ questionId: "q2", question: "q", answer: "a", confidence: "medium" }],
        completedAt: new Date().toISOString(),
      },
      PlanReview: { summary: "sum", findings: [] },
    });
    githubClient.getDefaultBranch.mockResolvedValue("develop"); // differs from repoEntry.defaultBranch ("main")
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 3,
        openQuestions: [{ id: "q3", question: "Which region?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.rejectPlan(run.id, "please redo the auth section");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.any(Object),
      run.id,
      expect.objectContaining({
        previousPlan: expect.objectContaining({ planVersion: 2 }),
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q2" })],
        planReviewFindings: expect.objectContaining({ summary: "sum" }),
      }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", config: "main", remote: "develop" }),
      "Config defaultBranch differs from GitHub, using remote value",
    );
  });

  it("in fresh mode, ignores prior plan/answer context even when it exists", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, plannerAgent, githubClient, logger } = buildDeps(run, {
      Plan: makePlan({ planVersion: 1 }),
      HumanAnswers: { answers: [{ questionId: "q1", answer: "yes" }] },
    });
    githubClient.getDefaultBranch.mockRejectedValue(new Error("github unreachable"));
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.rejectPlan(run.id, "start over", "api", "fresh");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const call = plannerAgent.run.mock.calls[0]![2] as Record<string, unknown>;
    expect(call.previousPlan).toBeUndefined();
    expect(call.humanAnswers).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", error: "github unreachable" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
  });

  it("without feedback text, skips RejectionContext creation and posts the plain rejection comment", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, artifactRepo, linearClient } = buildDeps(run, { Plan: makePlan({ planVersion: 1 }) });
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan(run.id);

    expect(artifactRepo.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "RejectionContext" }),
    );
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("Plan rejected (iterate). Replanning..."),
    );
  });
});

describe("OrchestratorService.runReview", () => {
  it("on approval, marks the run ready for human review", async () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 10 });
    const { deps, reviewerAgent, linearClient } = buildDeps(run, {
      ExecutionReport: {
        executionVersion: 1,
        summary: "s",
        filesChanged: [],
        checks: { lint: { status: "pass", details: "ok" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } },
        notes: [],
        prDraftCreated: true,
        score: 1,
        scoreRationale: "great",
      },
      Review: { reviewId: "rev-1", summary: "s", findings: [], overallVerdict: "approved" },
    });
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "Looks great",
      findings: [],
      overallVerdict: "approved",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runReview(run.id);

    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("Ready for Human Review"),
    );
  });
});

describe("OrchestratorService.markReady", () => {
  it("marks the run ready once checks are green and the review is approved", async () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 5 });
    const { deps, logger } = buildDeps(run, {
      ExecutionReport: {
        executionVersion: 2,
        summary: "s",
        filesChanged: [],
        checks: { lint: { status: "pass", details: "ok" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } },
        notes: [],
        prDraftCreated: true,
        score: 1,
        scoreRationale: "great",
      },
      Review: { reviewId: "rev-1", summary: "s", findings: [], overallVerdict: "approved" },
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.markReady(run.id);

    expect(result).toBeDefined();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: run.id }),
      "Run marked as ready for human review",
    );
  });

  it("refuses to mark ready when the review has unresolved blocker findings", async () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 5 });
    const { deps } = buildDeps(run, {
      ExecutionReport: {
        executionVersion: 1,
        summary: "s",
        filesChanged: [],
        checks: { lint: { status: "pass", details: "ok" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } },
        notes: [],
        prDraftCreated: true,
        score: 1,
        scoreRationale: "great",
      },
      Review: {
        reviewId: "rev-1",
        summary: "s",
        findings: [{ id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" }],
        overallVerdict: "approved",
      },
    });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.markReady(run.id)).rejects.toThrow(PolicyViolationError);
  });
});

describe("OrchestratorService.answerQuestions", () => {
  const openQuestionsPlan = makePlan({
    openQuestions: [
      { id: "q1", question: "Which env?", requiredForExecution: true },
      { id: "q2", question: "Optional detail?", requiredForExecution: false },
    ],
  });

  it("rejects when the run is not in a state that accepts answers", async () => {
    const run = makeRun({ state: RunState.Implementing });
    const { deps } = buildDeps(run, { Plan: openQuestionsPlan });
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions(run.id, [{ questionId: "q1", answer: "prod" }]),
    ).rejects.toThrow(PolicyError);
  });

  it("rejects an answer for a questionId that isn't on the latest plan", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded });
    const { deps } = buildDeps(run, { Plan: openQuestionsPlan });
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions(run.id, [{ questionId: "bogus", answer: "x" }]),
    ).rejects.toThrow(ValidationError);
  });

  it("throws when there is no Plan artifact at all", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded });
    const { deps } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions(run.id, [{ questionId: "q1", answer: "x" }]),
    ).rejects.toThrow(/No plan artifact found/);
  });

  it("in AwaitingPlanApproval, records the answers without re-planning", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const { deps, dashboardEmitter, plannerAgent, artifactRepo } = buildDeps(run, {
      Plan: openQuestionsPlan,
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions(run.id, [{ questionId: "q2", answer: "sure" }]);

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(plannerAgent.run).not.toHaveBeenCalled();
    expect(dashboardEmitter.emitQuestionsAnswered).toHaveBeenCalledWith(run.id, 1);
    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "HumanAnswers" }),
    );
  });

  it("rejects when a required question is left unanswered", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded });
    const { deps } = buildDeps(run, { Plan: openQuestionsPlan });
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions(run.id, [{ questionId: "q2", answer: "sure" }]),
    ).rejects.toThrow(/Missing answers for required questions/);
  });

  it("throws when the required answers are valid but no TaskBundle artifact exists", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded });
    const { deps } = buildDeps(run, { Plan: openQuestionsPlan });
    const svc = new OrchestratorService(deps as never);

    await expect(
      svc.answerQuestions(run.id, [{ questionId: "q1", answer: "prod" }]),
    ).rejects.toThrow(/No TaskBundle artifact found/);
  });

  it("re-plans with the human answers and proceeds to plan review when no blockers remain", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    const { deps, plannerAgent } = buildDeps(run, {
      Plan: openQuestionsPlan,
      TaskBundle: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] },
    });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [] }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions(run.id, [{ questionId: "q1", answer: "prod" }]);

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.any(Object),
      run.id,
      expect.objectContaining({ humanAnswers: [{ questionId: "q1", answer: "prod" }] }),
    );
  });

  it("re-pauses for clarification (incrementing the iteration count) when blockers remain and the max hasn't been hit", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    const { deps, plannerAgent, eventRepo } = buildDeps(run, {
      Plan: openQuestionsPlan,
      TaskBundle: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] },
    });
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: run.id, eventType: "NEEDS_HUMAN_CLARIFICATION", source: "x", payloadJson: {}, createdAt: new Date() },
    ]);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions(run.id, [{ questionId: "q1", answer: "prod" }]);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    const call = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c) => c[0].eventType === "NEEDS_HUMAN_CLARIFICATION" && c[0].source === "planner-agent",
    );
    expect((call![0] as { payloadJson: { iteration: number } }).payloadJson.iteration).toBe(2);
  });

  it("fails the run once clarification is exhausted (max iterations reached) with blockers still unresolved", async () => {
    const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 });
    const { deps, plannerAgent, eventRepo, logger } = buildDeps(run, {
      Plan: openQuestionsPlan,
      TaskBundle: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] },
    });
    eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: run.id, eventType: "NEEDS_HUMAN_CLARIFICATION", source: "x", payloadJson: {}, createdAt: new Date() },
      { id: "e2", runId: run.id, eventType: "NEEDS_HUMAN_CLARIFICATION", source: "x", payloadJson: {}, createdAt: new Date() },
      { id: "e3", runId: run.id, eventType: "NEEDS_HUMAN_CLARIFICATION", source: "x", payloadJson: {}, createdAt: new Date() },
      {
        id: "e4",
        runId: run.id,
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
        createdAt: new Date(),
      },
    ]);
    plannerAgent.run.mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }],
      }),
    );
    // Reaching Failed also runs updateSkillMetrics(success=false), which
    // should decrement via incrementFailure (not incrementSuccess).
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockResolvedValue({ id: "skill-1" }),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    const result = await svc.answerQuestions(run.id, [{ questionId: "q1", answer: "prod" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ clarificationCount: 3 }),
      "Clarification exhausted — run failed",
    );
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runManualReReview", () => {
  it("returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, planReviewerAgent } = buildDeps(run, { Plan: makePlan({ planVersion: 1 }) });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview(run.id, { note: "double check" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      run.id,
      { operatorNote: "double check" },
    );
  });

  it("also returns to AwaitingPlanApproval (not auto-chaining into revision) when the reviewer requests changes", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, planReviewerAgent } = buildDeps(run, { Plan: makePlan({ planVersion: 1 }) });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      summary: "needs work",
      findings: [{ id: "f1", severity: "important", type: "gap", title: "t", details: "d" }],
      overallVerdict: "changes_requested",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview(run.id);

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("throws when there is no Plan artifact", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const { deps } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview(run.id)).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("stays at AwaitingPlanApproval when the reviewer approves without revision", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, planReviewerAgent, logger } = buildDeps(run, { Plan: makePlan({ planVersion: 1 }) });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualPlanRevision(run.id);

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ verdict: "approved" }),
      "Manual plan revision: reviewer approved, no revision needed",
    );
  });

  it("drives a full plan revision when the reviewer requests changes", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 });
    const { deps, planReviewerAgent, planReviserAgent } = buildDeps(run, {
      Plan: makePlan({ planVersion: 1 }),
    });
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "r1",
      summary: "needs work",
      findings: [{ id: "f1", severity: "important", type: "gap", title: "t", details: "d" }],
      overallVerdict: "changes_requested",
    });
    planReviserAgent.run.mockResolvedValue({
      revision: { dispositions: [{ findingId: "f1", status: "accepted", rationale: "ok" }] },
      revisedPlan: makePlan({ planVersion: 2 }),
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualPlanRevision(run.id, { note: "quick pass" });

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(result.planVersion).toBe(2);
  });

  it("throws when there is no Plan artifact", async () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    const { deps } = buildDeps(run, {});
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualPlanRevision(run.id)).rejects.toThrow(/No plan artifact found/);
  });
});

describe("OrchestratorService.runExecution success path (no recovery, no timeout)", () => {
  it("completes the full happy path through to Done-adjacent ReadyForHumanReview, returning the final run", async () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1, planVersion: 1 });
    const { deps, executorAgent, reviewerAgent, linearClient } = buildDeps(run, {
      Plan: makePlan({ planVersion: 1 }),
      Review: { reviewId: "rev-1", summary: "s", findings: [], overallVerdict: "approved" },
      ExecutionReport: {
        executionVersion: 1,
        summary: "stand-in for the report the real ExecutorAgent would persist",
        filesChanged: [],
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "pass", details: "ok" },
        },
        notes: [],
        prDraftCreated: true,
        score: 1,
        scoreRationale: "clean",
      },
    });
    executorAgent.run.mockResolvedValue({
      report: {
        executionVersion: 1,
        summary: "Implemented it",
        filesChanged: ["src/a.ts", "src/b.ts"],
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "pass", details: "ok" },
        },
        notes: [],
        prDraftCreated: true,
        score: 1,
        scoreRationale: "clean",
      },
      prNumber: 11,
    });
    reviewerAgent.run.mockResolvedValue({
      reviewId: "rev-1",
      summary: "Great work",
      findings: [],
      overallVerdict: "approved",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runExecution(run.id);

    expect(result.state).toBe(RunState.ReadyForHumanReview);
    const execComment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find((c) =>
      (c[1] as string).includes("Execution Report"),
    )?.[1] as string;
    expect(execComment).toContain("### Files changed (2)");
    expect(execComment).not.toContain("<details>");
  });
});

describe("OrchestratorService.runRemediation", () => {
  it("applies remediation, posts the resolution/report comments and GitHub updates, then marks ready", async () => {
    const run = makeRun({ state: RunState.AddressingReview, branchName: "ai/run-1", prNumber: 9 });
    const { deps, artifactRepo, remediationAgent, gitService, githubSync, linearClient } = buildDeps(run, {
      ExecutionReport: {
        executionVersion: 1,
        summary: "s",
        filesChanged: [],
        checks: { lint: { status: "pass", details: "ok" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } },
        notes: [],
        prDraftCreated: true,
        score: 0.8,
        scoreRationale: "ok",
      },
    });
    // assertCanRemediate (checked at the top of runRemediation) requires a
    // "changes_requested" Review with findings; assertCanMarkReady (checked
    // at the end, via markReady()) requires an "approved" Review with no
    // blockers. In production something must persist an updated Review once
    // remediation resolves the findings -- here the mocked remediationAgent
    // doesn't do that itself, so this models that resolution directly by
    // having the artifact store's "Review" answer differently on the first
    // read (pre-remediation) vs. subsequent reads (post-remediation).
    let reviewReadCount = 0;
    artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Review") {
        reviewReadCount += 1;
        const payload =
          reviewReadCount === 1
            ? {
                reviewId: "rev-1",
                summary: "s",
                findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }],
                overallVerdict: "changes_requested",
              }
            : { reviewId: "rev-1", summary: "s", findings: [], overallVerdict: "approved" };
        return Promise.resolve({
          id: "artifact-Review",
          runId: run.id,
          type,
          version: 1,
          payloadJson: payload,
          rawText: "{}",
          createdAt: new Date(),
        });
      }
      const stored = artifactRepo.__store.get(type);
      if (stored === undefined) return Promise.resolve(null);
      return Promise.resolve({
        id: `artifact-${type}`,
        runId: run.id,
        type,
        version: 1,
        payloadJson: stored,
        rawText: "{}",
        createdAt: new Date(),
      });
    });
    remediationAgent.run.mockResolvedValue({
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed it", rationale: "valid point" }],
      executionReport: {
        executionVersion: 2,
        summary: "s2",
        filesChanged: [],
        checks: { lint: { status: "pass", details: "ok" }, typecheck: { status: "pass", details: "ok" }, tests: { status: "pass", details: "ok" } },
        notes: [],
        prDraftCreated: true,
        score: 0.9,
        scoreRationale: "better",
      },
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runRemediation(run.id, { "f1": 123 });

    expect(result.state).toBe(RunState.ReadyForHumanReview);
    expect(gitService.commitAndPush).toHaveBeenCalledWith(
      run.workingDirectory,
      "ai/run-1",
      expect.stringContaining("Remediation"),
    );
    expect(githubSync.postExecutionReportUpdate).toHaveBeenCalledWith(run.repo, 9, expect.objectContaining({ executionVersion: 2 }));
    expect(githubSync.postRemediationResolutions).toHaveBeenCalledWith(run.repo, 9, expect.any(Array), { f1: 123 });
    expect(linearClient.postComment).toHaveBeenCalledWith(
      run.linearIssueId,
      expect.stringContaining("Remediation Summary"),
    );
  });
});

describe("OrchestratorService answer-research re-plan branch (humanAnswers carried into the researcher + revised plan)", () => {
  it("injects prior human answers into both the researcher call and the subsequent re-plan", async () => {
    const run = makeRun({ state: RunState.Todo });
    const { deps, plannerAgent } = buildDeps(run, {
      HumanAnswers: { answers: [{ questionId: "q0", answer: "staging" }] },
      Plan: makePlan(),
    });
    const researcher = { run: vi.fn().mockResolvedValue({
      summary: "researched",
      answers: [{ questionId: "q1", question: "Which DB?", answer: "Postgres", confidence: "high" }],
      completedAt: new Date().toISOString(),
    }) };
    plannerAgent.run
      .mockResolvedValueOnce(
        makePlan({
          planVersion: 1,
          openQuestions: [{ id: "q1", question: "Which DB?", requiredForExecution: false }],
        }),
      )
      .mockResolvedValueOnce(makePlan({ planVersion: 2 }));
    const svc = new OrchestratorService({ ...deps, answerResearcherAgent: researcher } as never);

    const result = await svc.startRun("LIN-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(researcher.run).toHaveBeenCalledWith(
      expect.any(Object),
      expect.any(Object),
      run.id,
      { humanAnswers: [{ questionId: "q0", answer: "staging" }] },
    );
    const replanCall = plannerAgent.run.mock.calls[1]![2] as Record<string, unknown>;
    expect(replanCall.humanAnswers).toEqual([{ questionId: "q0", answer: "staging" }]);
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("runs distillation, transitions to Done, and cleans up the worktree + records skill success", async () => {
    const run = makeRun({
      state: RunState.ReadyForHumanReview,
      workingDirectory: "/tmp/worktrees/run-1",
    });
    const { deps, gitService, eventRepo } = buildDeps(run);
    gitService.resolveMainRepoPath.mockReturnValue("/tmp/main-repo");
    const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockResolvedValue({ id: "skill-1" }),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: run.id,
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
        createdAt: new Date(),
      },
    ]);
    const svc = new OrchestratorService({ ...deps, distillationAgent, agentSkillRepo } as never);

    const result = await svc.approveHumanReview(run.id);

    expect(result.state).toBe(RunState.Done);
    expect(distillationAgent.run).toHaveBeenCalledWith(run.id, expect.objectContaining({ id: run.id }));
    expect(gitService.removeWorktree).toHaveBeenCalledWith("/tmp/main-repo", "/tmp/worktrees/run-1");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith({ id: "skill-1" });
  });

  it("proceeds to Done even when the (best-effort) distillation agent throws", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps, logger } = buildDeps(run);
    const distillationAgent = { run: vi.fn().mockRejectedValue(new Error("distill boom")) };
    const svc = new OrchestratorService({ ...deps, distillationAgent } as never);

    const result = await svc.approveHumanReview(run.id);

    expect(result.state).toBe(RunState.Done);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: run.id, error: "distill boom" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });

  it("does not attempt worktree cleanup when the main repo path equals the working directory", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/repo/main" });
    const { deps, gitService } = buildDeps(run);
    gitService.resolveMainRepoPath.mockReturnValue("/repo/main");
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview(run.id);

    expect(gitService.removeWorktree).not.toHaveBeenCalled();
  });

  it("skips skill-metric updates when no skills were injected for the run", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps } = buildDeps(run);
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    await svc.approveHumanReview(run.id);

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("logs a warning (without throwing) when updating a skill's metrics fails", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    const { deps, eventRepo, logger } = buildDeps(run);
    eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: run.id,
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
        createdAt: new Date(),
      },
    ]);
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockRejectedValue(new Error("db down")),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    const result = await svc.approveHumanReview(run.id);

    expect(result.state).toBe(RunState.Done);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: run.id, skillId: "skill-1", error: "db down" }),
      "Failed to update skill metric",
    );
  });
});
