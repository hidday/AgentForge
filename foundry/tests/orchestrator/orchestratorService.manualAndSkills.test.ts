import { describe, it, expect, vi, beforeEach } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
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
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.AwaitingPlanApproval,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/wt",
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

function baseDeps() {
  const runRepo = {
    findActiveByIssueId: vi.fn(),
    findById: vi.fn(),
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
    create: vi.fn().mockResolvedValue({}),
    findByRunId: vi.fn().mockResolvedValue([]),
  };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      branchName: "ai/lin-1",
      labels: [],
      priority: 0,
      project: "test-project",
    }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: null, blockers: [] }),
  };
  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn().mockResolvedValue("main") };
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
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp"),
  };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = {
    syncState: vi.fn().mockResolvedValue(undefined),
    postReviewFindings: vi.fn(),
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };
  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const dashboardEmitter = {
    emitStateChanged: vi.fn(),
    emitArtifactCreated: vi.fn(),
    emitRunCreated: vi.fn(),
    emitQuestionsAnswered: vi.fn(),
  };

  return {
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    repoRegistry,
    gitService,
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
}

function trackRun(runRepo: ReturnType<typeof baseDeps>["runRepo"], initial: Run) {
  let currentRun = initial;
  runRepo.findById.mockImplementation(() => Promise.resolve(currentRun));
  runRepo.update.mockImplementation((_id: string, data: Partial<Run>) => {
    currentRun = { ...currentRun, ...data };
    return Promise.resolve(currentRun);
  });
  runRepo.updateState.mockImplementation((_id: string, state: RunState) => {
    currentRun = { ...currentRun, state };
    return Promise.resolve(currentRun);
  });
  return () => currentRun;
}

describe("OrchestratorService.runManualReReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when no Plan artifact exists", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualReReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });

  it("returns to AwaitingPlanApproval when the reviewer approves", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    deps.planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
    const reReviewEvent = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.RE_REVIEW_REQUESTED,
    );
    expect(reReviewEvent).toBeDefined();
  });

  it("still returns to AwaitingPlanApproval (not PlanRevision) when the reviewer requests changes", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    deps.planReviewerAgent.run.mockResolvedValue({
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [{ id: "f1", severity: "major", title: "t", details: "d" }],
    });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.runManualReReview("run-1");

    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("forwards the operator note to the plan reviewer agent and the transition payload", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    deps.planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });
    const svc = new OrchestratorService(deps as never);

    await svc.runManualReReview("run-1", { note: "double check auth" });

    expect(deps.planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { operatorNote: "double check auth" },
    );
    const reReviewEvent = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === RunEvent.RE_REVIEW_REQUESTED,
    );
    expect((reReviewEvent![0] as { payloadJson: { note?: string } }).payloadJson.note).toBe("double check auth");
  });
});

describe("OrchestratorService.runManualPlanRevision", () => {
  beforeEach(() => vi.clearAllMocks());

  it("throws when no Plan artifact exists", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow(/No plan artifact found/);
  });

  it("stays at AwaitingPlanApproval without revision when the reviewer approves", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    deps.planReviewerAgent.run.mockResolvedValue({ overallVerdict: "approved", summary: "ok", findings: [] });
    const svc = new OrchestratorService(deps as never);
    const revisionSpy = vi.spyOn(svc, "runPlanRevision");

    const result = await svc.runManualPlanRevision("run-1");

    expect(revisionSpy).not.toHaveBeenCalled();
    expect(result.state).toBe(RunState.AwaitingPlanApproval);
  });

  it("delegates to runPlanRevision with the operator note when changes are requested", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AwaitingPlanApproval }));
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve(makeArtifact({ payloadJson: makePlan() })) : Promise.resolve(null),
    );
    deps.planReviewerAgent.run.mockResolvedValue({
      overallVerdict: "changes_requested",
      summary: "needs work",
      findings: [{ id: "f1", severity: "major", title: "t", details: "d" }],
    });
    const svc = new OrchestratorService(deps as never);
    const revisionSpy = vi
      .spyOn(svc, "runPlanRevision")
      .mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));

    await svc.runManualPlanRevision("run-1", { note: "tighten scope" });

    expect(revisionSpy).toHaveBeenCalledWith("run-1", { note: "tighten scope" });
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  beforeEach(() => vi.clearAllMocks());

  it("transitions to Done and posts the completion comment when there is no distillation agent", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.ReadyForHumanReview }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(deps.linearClient.postComment).toHaveBeenCalledWith("LIN-1", expect.stringContaining("Done"));
  });

  it("runs the distillation agent before transitioning when one is configured", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.ReadyForHumanReview }));
    const distillationAgent = { run: vi.fn().mockResolvedValue(undefined) };
    const svc = new OrchestratorService({ ...deps, distillationAgent } as never);

    const result = await svc.approveHumanReview("run-1");

    expect(distillationAgent.run).toHaveBeenCalledWith("run-1", expect.objectContaining({ id: "run-1" }));
    expect(result.state).toBe(RunState.Done);
  });

  it("swallows distillation agent failures (best-effort) and still completes the run", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.ReadyForHumanReview }));
    const distillationAgent = { run: vi.fn().mockRejectedValue(new Error("distill boom")) };
    const svc = new OrchestratorService({ ...deps, distillationAgent } as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distill boom" }),
      expect.stringContaining("Distillation agent failed"),
    );
  });

  it("cleans up the worktree and updates skill metrics on completion (Done)", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/wt" }));
    deps.gitService.resolveMainRepoPath.mockReturnValue("/tmp/main");
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn(),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    deps.eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1", "s2"] }, createdAt: new Date() },
    ]);
    agentSkillRepo.incrementSuccess.mockResolvedValue({ id: "s1", successCount: 1, failureCount: 0, utilityScore: 0.5 });
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);

    await svc.approveHumanReview("run-1");

    expect(deps.gitService.removeWorktree).toHaveBeenCalledWith("/tmp/main", "/tmp/wt");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("s1");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("s2");
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
  });

  it("does not clean up the worktree when workingDirectory already is the main repo path", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/main" }));
    deps.gitService.resolveMainRepoPath.mockReturnValue("/tmp/main");
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(deps.gitService.removeWorktree).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService skill tracking (retrieveSkillsForPlanning / updateSkillMetrics)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("startRun returns [] for skill retrieval and records no SKILL_INJECTION event when agentSkillRepo is absent", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.Todo }));
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    deps.repoRegistry.resolveForIssue.mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    });
    deps.repoRegistry.resolveWorkingDirectory.mockReturnValue("/tmp/wd");
    deps.runRepo.create.mockResolvedValue(makeRun({ state: RunState.Todo, planVersion: 0 }));
    deps.gitService.setupRunWorktree.mockResolvedValue({ worktreePath: "/tmp/wt", branchName: "ai/run-1" });
    deps.plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.startRun("LIN-1");

    expect(deps.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      { priorSkills: [] },
    );
    const skillEvent = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(skillEvent).toBeUndefined();
  });

  it("startRun injects top-k relevant skills and records a SKILL_INJECTION event when agentSkillRepo returns matches", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.Todo, linearIssueTitle: "Fix auth bug" }));
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    deps.repoRegistry.resolveForIssue.mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    });
    deps.repoRegistry.resolveWorkingDirectory.mockReturnValue("/tmp/wd");
    deps.runRepo.create.mockResolvedValue(makeRun({ state: RunState.Todo, planVersion: 0, linearIssueTitle: "Fix auth bug" }));
    deps.gitService.setupRunWorktree.mockResolvedValue({ worktreePath: "/tmp/wt", branchName: "ai/run-1" });
    deps.plannerAgent.run.mockResolvedValue(makePlan());
    const skills = [{ id: "s1", repoSlug: "test-repo", name: "n", description: "d", taskCategory: "auth", skillMarkdown: "md", utilityScore: 0.8, lastUsedAt: new Date() }];
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn().mockResolvedValue(skills),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn(),
    };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.startRun("LIN-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.stringContaining("Fix auth bug"),
      expect.any(Number),
    );
    expect(deps.plannerAgent.run).toHaveBeenCalledWith(expect.anything(), expect.any(String), { priorSkills: skills });
    const skillEvent = (deps.eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(skillEvent).toBeDefined();
    expect((skillEvent![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds).toEqual(["s1"]);
  });

  it("updateSkillMetrics increments failure (not success) and swallows per-skill errors on a Failed run", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.AddressingReview, branchName: "ai/run-1" }));
    deps.eventRepo.findByRunId.mockResolvedValue([
      { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1"] }, createdAt: new Date() },
      { id: "e2", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1", "s2"] }, createdAt: new Date() },
    ]);
    const agentSkillRepo = {
      findTopKByRelevance: vi.fn(),
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockImplementation((id: string) => {
        if (id === "s1") return Promise.reject(new Error("db down"));
        return Promise.resolve({ id, successCount: 0, failureCount: 1, utilityScore: 0 });
      }),
      archiveIfLowUtility: vi.fn(),
    };
    const svc = new OrchestratorService({ ...deps, agentSkillRepo } as never);
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Review"
        ? Promise.resolve(makeArtifact({ type: "Review", payloadJson: { overallVerdict: "changes_requested", findings: [] } }))
        : Promise.resolve(null),
    );

    // Drive a transition into Failed via CLARIFICATION_EXHAUSTED semantics by calling the
    // private path indirectly through answerQuestions is complex; instead exercise
    // updateSkillMetrics directly through the public surface that reaches it: a run
    // transitioning to Failed. We simulate this by transitioning HumanClarificationNeeded -> Failed.
    trackRun(deps.runRepo, makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }));
    deps.artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve(makeArtifact({ payloadJson: makePlan({ openQuestions: [{ id: "q1", question: "?", requiredForExecution: true }] }) }));
      if (type === "TaskBundle") return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: {} }));
      return Promise.resolve(null);
    });
    deps.eventRepo.findByRunId.mockResolvedValue([
      { id: "e0", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e1", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e2", runId: "run-1", eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION, source: "planner-agent", payloadJson: {}, createdAt: new Date() },
      { id: "e3", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1"] }, createdAt: new Date() },
    ]);
    // Still has an unresolved required question after re-planning, so the
    // clarification-exhaustion path (not runPlanReview) is what transitions to Failed.
    deps.plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 2, openQuestions: [{ id: "q1", question: "?", requiredForExecution: true }] }),
    );

    await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "a" }]);

    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("s1");
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "s1" }),
      "Failed to update skill metric",
    );
  });
});

describe("OrchestratorService.buildTaskBundle default branch resolution", () => {
  beforeEach(() => vi.clearAllMocks());

  it("uses GitHub's remote default branch when it differs from the config value", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.Todo }));
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const repoEntry = {
      name: "test-repo",
      defaultBranch: "master",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    };
    deps.repoRegistry.resolveForIssue.mockReturnValue(repoEntry);
    deps.repoRegistry.getRepoByName.mockReturnValue(repoEntry);
    deps.repoRegistry.resolveWorkingDirectory.mockReturnValue("/tmp/wd");
    deps.runRepo.create.mockResolvedValue(makeRun({ state: RunState.Todo, planVersion: 0 }));
    deps.gitService.setupRunWorktree.mockResolvedValue({ worktreePath: "/tmp/wt", branchName: "ai/run-1" });
    deps.githubClient.getDefaultBranch.mockResolvedValue("main");
    deps.plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.startRun("LIN-1");

    expect(deps.plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ repo: expect.objectContaining({ defaultBranch: "main" }) }),
      expect.any(String),
      expect.anything(),
    );
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ config: "master", remote: "main" }),
      expect.stringContaining("Config defaultBranch differs"),
    );
  });

  it("falls back to the config default branch when GitHub lookup throws", async () => {
    const deps = baseDeps();
    trackRun(deps.runRepo, makeRun({ state: RunState.Todo }));
    deps.runRepo.findActiveByIssueId.mockResolvedValue(null);
    deps.repoRegistry.resolveForIssue.mockReturnValue({
      name: "test-repo",
      defaultBranch: "main",
      allowedPaths: ["src/"],
      protectedPaths: [],
      constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    });
    deps.repoRegistry.resolveWorkingDirectory.mockReturnValue("/tmp/wd");
    deps.runRepo.create.mockResolvedValue(makeRun({ state: RunState.Todo, planVersion: 0 }));
    deps.gitService.setupRunWorktree.mockResolvedValue({ worktreePath: "/tmp/wt", branchName: "ai/run-1" });
    deps.githubClient.getDefaultBranch.mockRejectedValue(new Error("network down"));
    deps.plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.startRun("LIN-1");

    expect(deps.plannerAgent.run).toHaveBeenCalledWith(
      expect.objectContaining({ repo: expect.objectContaining({ defaultBranch: "main" }) }),
      expect.any(String),
      expect.anything(),
    );
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", error: "network down" }),
      expect.stringContaining("Failed to resolve default branch"),
    );
  });
});
