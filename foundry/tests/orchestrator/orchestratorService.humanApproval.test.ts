import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, RunEventRecord } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: "Add OAuth2 support",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.AwaitingPlanApproval,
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

function buildDeps(store: TestStore, extra: Record<string, unknown> = {}) {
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
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
  };

  const githubClient = {
    getPRDiff: vi.fn().mockResolvedValue("diff"),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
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
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    }),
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
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = {
    run: vi.fn().mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" }),
  };
  const planReviserAgent = {
    run: vi.fn().mockImplementation(async (plan: Plan) => ({
      revision: { originalPlanVersion: plan.planVersion, revisedPlanVersion: plan.planVersion + 1, reviewId: "pr-1", dispositions: [] },
      revisedPlan: makePlan({ planVersion: plan.planVersion + 1 }),
    })),
  };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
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
      ...extra,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    gitService,
    logger,
  };
}

describe("OrchestratorService.runManualReReview", () => {
  it("always returns to AwaitingPlanApproval when the plan reviewer approves", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, planReviewerAgent } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("also returns to AwaitingPlanApproval (not PlanRevision) when the plan reviewer requests changes", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, planReviewerAgent, eventRepo } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      summary: "Needs fixes",
      findings: [{ id: "f1", severity: "nit", type: "style", title: "t", details: "d" }],
      overallVerdict: "changes_requested",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    // Only PLAN_REVIEW_APPROVED is recorded on this path, never
    // PLAN_REVIEW_CHANGES_REQUESTED -- runManualReReview never auto-chains
    // into revision.
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_APPROVED);
    expect(eventTypes).not.toContain(RunEvent.PLAN_REVIEW_CHANGES_REQUESTED);
  });

  it("passes the operator note through to both the RE_REVIEW_REQUESTED event payload and the plan reviewer agent", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, planReviewerAgent, eventRepo } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" });
    const svc = new OrchestratorService(deps as never);

    await svc.runManualReReview("run-1", { note: "Double-check pagination" });

    expect(planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "Double-check pagination" },
    );
    const triggerEvent = eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.RE_REVIEW_REQUESTED,
    );
    expect((triggerEvent![0] as { payloadJson: { trigger: string; note?: string } }).payloadJson).toMatchObject(
      { trigger: "re-review", note: "Double-check pagination" },
    );
  });

  it("throws when there is no Plan artifact for the run", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.AwaitingPlanApproval }), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  it("returns to AwaitingPlanApproval without revising when the plan reviewer approves", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan() })],
      events: [],
    };
    const { deps, planReviewerAgent, planReviserAgent } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({ reviewId: "pr-1", summary: "OK", findings: [], overallVerdict: "approved" });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualPlanRevision("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    expect(planReviserAgent.run).not.toHaveBeenCalled();
  });

  it("chains into runPlanRevision when the plan reviewer requests changes", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, planReviewerAgent, planReviserAgent, eventRepo } = buildDeps(store);
    planReviewerAgent.run.mockResolvedValue({
      reviewId: "pr-1",
      summary: "Needs fixes",
      findings: [{ id: "f1", severity: "important", type: "bug", title: "t", details: "d" }],
      overallVerdict: "changes_requested",
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualPlanRevision("run-1", { note: "Simplify the API" });

    expect(planReviserAgent.run).toHaveBeenCalledTimes(1);
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).toContain(RunEvent.PLAN_REVIEW_CHANGES_REQUESTED);
    expect(eventTypes).toContain(RunEvent.PLAN_REVISED);
  });

  it("throws when there is no Plan artifact for the run", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.AwaitingPlanApproval }), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("transitions ReadyForHumanReview -> Done and posts the completion comment when there is no distillationAgent", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const { deps, linearClient } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Done"),
    );
    expect(comment).toBeDefined();
  });

  it("runs the distillation agent before transitioning when one is configured", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
    const { deps } = buildDeps(store, { distillationAgent });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(distillationAgent.run).toHaveBeenCalledWith("run-1", expect.objectContaining({ id: "run-1" }));
    expect(result.state).toBe(RunState.Done);
  });

  it("swallows a distillation agent failure, logs a warning, and still completes the run", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const distillationAgent = { run: vi.fn().mockRejectedValue(new Error("distillation blew up")) };
    const { deps, logger } = buildDeps(store, { distillationAgent });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Distillation agent failed"),
    );
    expect(warnCall).toBeDefined();
    expect((warnCall![0] as { error: string }).error).toBe("distillation blew up");
  });

  it("logs a string error message when the distillation agent rejects with a non-Error value", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const distillationAgent = { run: vi.fn().mockRejectedValue("plain string failure") };
    const { deps, logger } = buildDeps(store, { distillationAgent });
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Distillation agent failed"),
    );
    expect((warnCall![0] as { error: string }).error).toBe("plain string failure");
  });
});

describe("OrchestratorService -- worktree cleanup and skill metrics on terminal transitions", () => {
  it("removes the worktree when the run's working directory differs from the main repo path, on reaching Done", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/worktree-123" }), artifacts: [], events: [] };
    const { deps, gitService } = buildDeps(store);
    gitService.resolveMainRepoPath.mockReturnValue("/repos/test-repo");
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(gitService.removeWorktree).toHaveBeenCalledWith("/repos/test-repo", "/tmp/worktree-123");
  });

  it("does NOT remove the worktree when the main repo path equals the run's working directory", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/repos/test-repo" }), artifacts: [], events: [] };
    const { deps, gitService } = buildDeps(store);
    gitService.resolveMainRepoPath.mockReturnValue("/repos/test-repo");
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(gitService.removeWorktree).not.toHaveBeenCalled();
  });

  it("does nothing with skill metrics when there is no agentSkillRepo dependency", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-1"] }, createdAt: new Date() },
      ],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);

    // Should not throw even though there are SKILL_INJECTION events, since
    // agentSkillRepo is undefined.
    await expect(svc.approveHumanReview("run-1")).resolves.toBeDefined();
  });

  it("does nothing with skill metrics when there are no SKILL_INJECTION events, even with agentSkillRepo configured", async () => {
    const store: TestStore = { run: makeRun({ state: RunState.ReadyForHumanReview }), artifacts: [], events: [] };
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps } = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
  });

  it("increments success for each distinct injected skill (deduped across multiple SKILL_INJECTION events) and archives if low utility, on Done", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-1", "skill-2"] }, createdAt: new Date() },
        { id: "e2", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-1"] }, createdAt: new Date() },
      ],
    };
    const updatedSkill = { id: "skill-1", utilityScore: 0.9 };
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockResolvedValue(updatedSkill),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const { deps } = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    // Deduped: only 2 distinct skill ids, not 3 raw entries.
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-2");
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledWith(updatedSkill);
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
  });

  it("increments failure (not success) for injected skills when the run transitions to Failed", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ openQuestions: [{ id: "q1", question: "Still blocked?", requiredForExecution: true }] }) })],
      events: [
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-9"] }, createdAt: new Date() },
        { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
        { id: "e3", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
        { id: "e4", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      ],
    };
    const updatedSkill = { id: "skill-9", utilityScore: 0.1 };
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockResolvedValue(updatedSkill),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const taskBundleArtifact = asArtifact({ type: "TaskBundle", version: 1, payloadJson: { issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 }, repo: { name: "test-repo", defaultBranch: "main", workingBranch: "ai/lin-1", repoPath: "/tmp", allowedPaths: [], protectedPaths: [] }, constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] }, definitionOfDone: [] } });
    store.artifacts.push(taskBundleArtifact);
    const { deps, plannerAgent } = buildDeps(store, { agentSkillRepo });
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "Still blocked?", requiredForExecution: true }] }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still unclear" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-9");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("logs a warning and continues when updating a skill's metric throws", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["skill-1"] }, createdAt: new Date() },
      ],
    };
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockRejectedValue(new Error("db down")),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const { deps, logger } = buildDeps(store, { agentSkillRepo });
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approveHumanReview("run-1")).resolves.toBeDefined();

    const warnCall = (logger.warn as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => typeof c[1] === "string" && (c[1] as string).includes("Failed to update skill metric"),
    );
    expect(warnCall).toBeDefined();
    expect(agentSkillRepo.archiveIfLowUtility).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.retrieveSkillsForPlanning (via rejectPlan)", () => {
  it("returns an empty array and does not record a SKILL_INJECTION event when there is no agentSkillRepo", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const { deps, plannerAgent, eventRepo } = buildDeps(store);
    plannerAgent.run.mockImplementation(async () => {
      store.artifacts.push(asArtifact({ type: "Plan", version: 2, payloadJson: makePlan({ planVersion: 2 }) }));
      return makePlan({ planVersion: 2, openQuestions: [] });
    });
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ priorSkills: [] }),
    );
    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).not.toContain("SKILL_INJECTION");
  });

  it("queries agentSkillRepo with the run's repo/title and records SKILL_INJECTION when skills are found", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1, repo: "test-repo", linearIssueTitle: "Add OAuth2 support" }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const foundSkills = [{ id: "skill-1", repoSlug: "test-repo", name: "x", description: "y", taskCategory: "auth", skillMarkdown: "md", utilityScore: 0.5, lastUsedAt: new Date() }];
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue(foundSkills) };
    const { deps, plannerAgent, eventRepo } = buildDeps(store, { agentSkillRepo });
    plannerAgent.run.mockImplementation(async () => {
      store.artifacts.push(asArtifact({ type: "Plan", version: 2, payloadJson: makePlan({ planVersion: 2 }) }));
      return makePlan({ planVersion: 2, openQuestions: [] });
    });
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.stringContaining("Add OAuth2 support"),
      expect.any(Number),
    );
    const injectionEvent = eventRepo.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(injectionEvent).toBeDefined();
    expect((injectionEvent![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds).toEqual([
      "skill-1",
    ]);
    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({ priorSkills: foundSkills }),
    );
  });

  it("does not record a SKILL_INJECTION event when agentSkillRepo returns no matching skills", async () => {
    const store: TestStore = {
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [asArtifact({ type: "Plan", version: 1, payloadJson: makePlan({ planVersion: 1 }) })],
      events: [],
    };
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue([]) };
    const { deps, plannerAgent, eventRepo } = buildDeps(store, { agentSkillRepo });
    plannerAgent.run.mockImplementation(async () => {
      store.artifacts.push(asArtifact({ type: "Plan", version: 2, payloadJson: makePlan({ planVersion: 2 }) }));
      return makePlan({ planVersion: 2, openQuestions: [] });
    });
    const svc = new OrchestratorService(deps as never);

    await svc.rejectPlan("run-1");

    const eventTypes = eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
    expect(eventTypes).not.toContain("SKILL_INJECTION");
  });
});
