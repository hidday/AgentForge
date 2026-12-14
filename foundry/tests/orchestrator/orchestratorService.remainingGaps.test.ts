import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: "ai/lin-1",
    prNumber: 42,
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
    summary: "Plan",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
    testPlan: "Run tests",
    confidence: 0.9,
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "done",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "solid",
    ...overrides,
  };
}

function makeRepoEntry() {
  return {
    name: "test-repo",
    defaultBranch: "main",
    allowedPaths: ["src/"],
    protectedPaths: [],
    constraints: { requiredChecks: [], maxFilesChanged: 50, maxDiffLines: 5000, forbiddenPatterns: [], mustNotTouch: [] },
  };
}

function buildDeps() {
  const runRepo = { findActiveByIssueId: vi.fn(), findById: vi.fn(), findAll: vi.fn(), create: vi.fn(), findByIssueId: vi.fn(), update: vi.fn(), updateState: vi.fn() };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }), findByRunId: vi.fn(), findLatestByType: vi.fn().mockResolvedValue(null) };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) };
  const linearClient = {
    getIssue: vi.fn().mockResolvedValue({ id: "LIN-1", title: "T", description: "D", branchName: "ai/lin-1", labels: [], priority: 1 }),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn().mockResolvedValue({ parent: undefined, blockers: [] }),
  };
  const githubClient = { getDefaultBranch: vi.fn().mockResolvedValue("main"), getPRDiff: vi.fn().mockResolvedValue("diff") };
  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(makeRepoEntry()),
    getDefaultRepo: vi.fn().mockReturnValue(makeRepoEntry()),
  };
  const linearSync = { syncState: vi.fn().mockResolvedValue(undefined) };
  const githubSync = { syncState: vi.fn().mockResolvedValue(undefined), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn(), postExecutionReportUpdate: vi.fn().mockResolvedValue(undefined) };
  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue("/tmp/worktree"),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const plannerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const agentSkillRepo = {
    findTopKByRelevance: vi.fn().mockResolvedValue([]),
    incrementSuccess: vi.fn(),
    incrementFailure: vi.fn(),
    archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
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
      planReviewerAgent: { run: vi.fn() },
      planReviserAgent: { run: vi.fn() },
      executorAgent: { run: vi.fn() },
      reviewerAgent: { run: vi.fn() },
      remediationAgent,
      agentSkillRepo,
      logger,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    gitService,
    githubSync,
    logger,
    plannerAgent,
    remediationAgent,
    agentSkillRepo,
  };
}

describe("OrchestratorService.approvePlan", () => {
  it("throws when there is no plan artifact for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun());
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.approvePlan("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("records the approved plan version, transitions to Implementing, and posts a plain approval comment", async () => {
    const { deps, runRepo, artifactRepo, linearClient, logger } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan({ planVersion: 3 }) }) : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: 3 }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Implementing, approvedPlanVersion: 3 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approvePlan("run-1");

    expect(runRepo.update).toHaveBeenCalledWith("run-1", { approvedPlanVersion: 3 });
    expect(linearClient.postComment).toHaveBeenCalledWith("LIN-1", "Plan v3 approved. Starting implementation...");
    expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({ hasOperatorNote: false }), "Plan approved");
    expect(result.state).toBe(RunState.Implementing);
  });

  it("includes the operator note in both the transition payload and the Linear comment", async () => {
    const { deps, runRepo, artifactRepo, linearClient } = buildDeps();
    runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan({ planVersion: 1 }) }) : Promise.resolve(null),
    );
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: 1 }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }));
    const svc = new OrchestratorService(deps as never);

    await svc.approvePlan("run-1", { note: "fast-track this one" });

    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      expect.stringContaining("> fast-track this one"),
    );
  });
});

describe("OrchestratorService.runManualPlanRevision guard", () => {
  it("throws when there is no plan artifact for the run", async () => {
    const { deps, runRepo, artifactRepo } = buildDeps();
    const run = makeRun({ state: RunState.AwaitingPlanApproval });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState.mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }));
    artifactRepo.findLatestByType.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);

    await expect(svc.runManualPlanRevision("run-1")).rejects.toThrow("No plan artifact found for run run-1");
  });
});

describe("OrchestratorService.retryRun blocking questions", () => {
  it("pauses for human clarification when the retried plan has a blocking open question", async () => {
    const { deps, runRepo, plannerAgent, logger } = buildDeps();
    const run = makeRun({ state: RunState.Todo });
    runRepo.findById.mockResolvedValue(run);
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 1 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 1 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }));
    plannerAgent.run.mockResolvedValue(
      makePlan({ openQuestions: [{ id: "q1", question: "Which env?", requiredForExecution: true }] }),
    );
    const svc = new OrchestratorService(deps as never);
    const runPlanReviewSpy = vi.spyOn(svc, "runPlanReview");

    const result = await svc.retryRun("run-1");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(runPlanReviewSpy).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ blockingCount: 1 }),
      "Plan has blocking questions, pausing for human clarification",
    );
  });
});

describe("OrchestratorService.rejectPlan iterate mode with full replan context", () => {
  it("injects prior human answers, researched answers, and plan review findings into the re-plan, and pauses again if blockers remain", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent, logger } = buildDeps();
    const run = makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    runRepo.findById.mockResolvedValue(run);
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 3 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 3 }));
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "RejectionContext") return Promise.resolve({ payloadJson: { planVersion: 2, feedback: "needs more detail", source: "api", mode: "iterate" } });
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan({ planVersion: 2 }) });
      if (type === "HumanAnswers") return Promise.resolve({ payloadJson: { answers: [{ questionId: "q1", answer: "yes" }] } });
      if (type === "ResearchedAnswers") {
        return Promise.resolve({ payloadJson: { summary: "s", completedAt: "now", answers: [{ questionId: "q2", question: "q", answer: "a", confidence: "high" }] } });
      }
      if (type === "PlanReview") return Promise.resolve({ payloadJson: { summary: "review summary", findings: [{ id: "f1", severity: "nit", title: "t", details: "d" }] } });
      return Promise.resolve(null);
    });
    plannerAgent.run.mockResolvedValue(
      makePlan({ planVersion: 3, openQuestions: [{ id: "q3", question: "Still unclear", requiredForExecution: true }] }),
    );
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 3 }));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.rejectPlan("run-1", "please reconsider", "api", "iterate");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [expect.objectContaining({ questionId: "q2" })],
        planReviewFindings: { summary: "review summary", findings: [expect.objectContaining({ id: "f1" })] },
      }),
    );
    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ blockingCount: 1 }),
      "Re-plan after rejection has blocking questions, pausing for human clarification",
    );
  });
});

describe("OrchestratorService worktree cleanup on terminal transitions", () => {
  it("removes the worktree when the run reaches Done from a worktree distinct from the main repo", async () => {
    const { deps, runRepo, gitService, logger } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/worktree-run-1" });
    runRepo.findById.mockResolvedValue(run);
    gitService.resolveMainRepoPath.mockReturnValue("/repo/main");
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done, workingDirectory: "/tmp/worktree-run-1" }));
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(gitService.removeWorktree).toHaveBeenCalledWith("/repo/main", "/tmp/worktree-run-1");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", worktreePath: "/tmp/worktree-run-1", mainRepoPath: "/repo/main" }),
      "Cleaning up run worktree",
    );
  });
});

describe("OrchestratorService.buildTaskBundle (via runPlanReview)", () => {
  it("prefers the remote default branch and warns when it differs from the configured value", async () => {
    const { deps, runRepo, artifactRepo, githubClient, logger } = buildDeps();
    const run = makeRun({ state: RunState.PlanReview });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) =>
      type === "Plan" ? Promise.resolve({ payloadJson: makePlan() }) : Promise.resolve(null),
    );
    githubClient.getDefaultBranch.mockResolvedValue("master");
    (deps.planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
    const svc = new OrchestratorService(deps as never);

    await svc.runPlanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", config: "main", remote: "master" }),
      "Config defaultBranch differs from GitHub, using remote value",
    );
    expect(deps.planReviewerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ repo: expect.objectContaining({ defaultBranch: "master" }) }),
      "run-1",
    );
  });
});

describe("OrchestratorService.formatExecutionReportComment (via runRemediation)", () => {
  it("collapses a long file list into a <details> block and includes a notes section", async () => {
    const { deps, runRepo, artifactRepo, linearClient, remediationAgent } = buildDeps();
    const run = makeRun({ state: RunState.AddressingReview });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") {
        return Promise.resolve({
          payloadJson: { reviewId: "rev-1", summary: "s", overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "nit", type: "x", file: "a.ts", title: "t", details: "d" }] },
        });
      }
      if (type === "ExecutionReport") return Promise.resolve({ payloadJson: makeExecutionReport() });
      return Promise.resolve(null);
    });
    const manyFiles = Array.from({ length: 12 }, (_, i) => `src/file${i}.ts`);
    remediationAgent.run.mockResolvedValue({
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed", rationale: "r" }],
      executionReport: makeExecutionReport({ executionVersion: 2, filesChanged: manyFiles, notes: ["Watch out for X", "Also Y"] }),
      reviewId: "rev-1",
      readyForHumanReview: true,
    });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.AIReview }))
      .mockResolvedValueOnce(makeRun({ state: RunState.ReadyForHumanReview }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    await svc.runRemediation("run-1");

    const reportComment = linearClient.postComment.mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("Execution Report (v2)"),
    )?.[1] as string;
    expect(reportComment).toContain("<details>");
    expect(reportComment).toContain("Files changed (12)");
    expect(reportComment).toContain("### Notes");
    expect(reportComment).toContain("Watch out for X");
  });

  it("omits the files-changed section entirely when the executor touched no files", async () => {
    const { deps, runRepo, artifactRepo, linearClient, remediationAgent } = buildDeps();
    const run = makeRun({ state: RunState.AddressingReview });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Review") {
        return Promise.resolve({
          payloadJson: { reviewId: "rev-1", summary: "s", overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "nit", type: "x", file: "a.ts", title: "t", details: "d" }] },
        });
      }
      if (type === "ExecutionReport") return Promise.resolve({ payloadJson: makeExecutionReport() });
      return Promise.resolve(null);
    });
    remediationAgent.run.mockResolvedValue({
      resolution: [{ findingId: "f1", status: "accepted", action: "fixed", rationale: "r" }],
      executionReport: makeExecutionReport({ executionVersion: 2, filesChanged: [], notes: [] }),
      reviewId: "rev-1",
      readyForHumanReview: true,
    });
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.AddressingReview }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.AIReview }))
      .mockResolvedValueOnce(makeRun({ state: RunState.ReadyForHumanReview }));
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "markReady").mockResolvedValue(makeRun({ state: RunState.ReadyForHumanReview }));

    await svc.runRemediation("run-1");

    const reportComment = linearClient.postComment.mock.calls.find((c: unknown[]) =>
      (c[1] as string).includes("Execution Report (v2)"),
    )?.[1] as string;
    expect(reportComment).not.toContain("Files changed");
    expect(reportComment).not.toContain("### Notes");
  });
});

describe("OrchestratorService.maybeResearchAndReplan with existing human answers", () => {
  it("passes previously submitted human answers through to both the researcher and the follow-up re-plan call", async () => {
    const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
    const answerResearcherAgent = { run: vi.fn() };
    const depsWithResearcher = { ...deps, answerResearcherAgent };
    const run = makeRun({ state: RunState.Todo });
    runRepo.findById.mockResolvedValue(run);
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "ResearchedAnswers") return Promise.resolve(null);
      if (type === "HumanAnswers") return Promise.resolve({ payloadJson: { answers: [{ questionId: "q1", answer: "Auth0" }] } });
      if (type === "TaskBundle") return Promise.resolve({ payloadJson: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] } });
      return Promise.resolve(null);
    });
    const planWithQuestion = makePlan({ openQuestions: [{ id: "q1", question: "Which provider?", requiredForExecution: false }] });
    const revisedPlan = makePlan({ planVersion: 2, openQuestions: [] });
    plannerAgent.run.mockResolvedValueOnce(planWithQuestion).mockResolvedValueOnce(revisedPlan);
    answerResearcherAgent.run.mockResolvedValue({
      summary: "resolved",
      answers: [{ questionId: "q1", question: "Which provider?", answer: "Auth0", confidence: "high" }],
      completedAt: "now",
    });
    runRepo.update
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning, planVersion: 1 }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview, planVersion: 2 }));
    const svc = new OrchestratorService(depsWithResearcher as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.retryRun("run-1");

    expect(answerResearcherAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { humanAnswers: [{ questionId: "q1", answer: "Auth0" }] },
    );
    expect(plannerAgent.run).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      "run-1",
      expect.objectContaining({ humanAnswers: [{ questionId: "q1", answer: "Auth0" }] }),
    );
  });
});

describe("OrchestratorService skill metrics (via retryRun and terminal transitions)", () => {
  it("injects top-ranked skills and records a SKILL_INJECTION event during planning when agentSkillRepo returns matches", async () => {
    const { deps, runRepo, eventRepo, plannerAgent, agentSkillRepo } = buildDeps();
    const run = makeRun({ state: RunState.Todo, linearIssueTitle: "Add OAuth support" });
    runRepo.findById.mockResolvedValue(run);
    agentSkillRepo.findTopKByRelevance.mockResolvedValue([
      { id: "skill-1", repoSlug: "test-repo", name: "oauth", description: null, taskCategory: "auth", skillMarkdown: "...", utilityScore: 0.8, lastUsedAt: new Date() },
    ]);
    runRepo.update.mockResolvedValue(makeRun({ ...run, state: RunState.Planning, planVersion: 1 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ ...run, state: RunState.PlanReview, planVersion: 1 }));
    plannerAgent.run.mockResolvedValue(makePlan());
    const svc = new OrchestratorService(deps as never);
    vi.spyOn(svc, "runPlanReview").mockResolvedValue(makeRun({ state: RunState.PlanReview }));

    await svc.retryRun("run-1");

    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith("test-repo", expect.stringContaining("Add OAuth support"), expect.any(Number));
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-1"] } }),
    );
    expect(plannerAgent.run).toHaveBeenCalled();
  });

  it("increments success and archives low-utility skills when a run with injected skills reaches Done", async () => {
    const { deps, runRepo, eventRepo, agentSkillRepo } = buildDeps();
    const run = makeRun({ state: RunState.ReadyForHumanReview });
    runRepo.findById.mockResolvedValue(run);
    eventRepo.findByRunId.mockResolvedValue([
      { eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-1", "skill-2"] } },
      { eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-2"] } },
    ]);
    const updatedSkill = { id: "skill-1", repoSlug: "test-repo", utilityScore: 0.9 };
    agentSkillRepo.incrementSuccess.mockImplementation((id: string) => Promise.resolve({ ...updatedSkill, id }));
    runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Done }));
    const svc = new OrchestratorService(deps as never);

    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-2");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
  });

  it("increments failure for injected skills, and logs a warning instead of failing the run when archiving a low-utility skill throws, once clarification is exhausted", async () => {
    const { deps, runRepo, artifactRepo, eventRepo, plannerAgent, agentSkillRepo, logger } = buildDeps();
    const run = makeRun({ state: RunState.HumanClarificationNeeded });
    runRepo.findById.mockResolvedValue(run);
    const blockingQuestion = { id: "q1", question: "Which provider?", requiredForExecution: true };
    artifactRepo.findLatestByType.mockImplementation((_id: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ payloadJson: makePlan({ openQuestions: [blockingQuestion] }) });
      if (type === "TaskBundle") return Promise.resolve({ payloadJson: { issue: {}, repo: {}, constraints: {}, definitionOfDone: [] } });
      return Promise.resolve(null);
    });
    // Same event list backs both the clarification-count check and, after the
    // run fails, the skill-metrics lookup inside updateSkillMetrics().
    eventRepo.findByRunId.mockResolvedValue([
      { eventType: "NEEDS_HUMAN_CLARIFICATION" },
      { eventType: "NEEDS_HUMAN_CLARIFICATION" },
      { eventType: "NEEDS_HUMAN_CLARIFICATION" },
      { eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-1"] } },
    ]);
    plannerAgent.run.mockResolvedValue(makePlan({ planVersion: 2, openQuestions: [blockingQuestion] }));
    runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));
    runRepo.updateState
      .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
      .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 2 }))
      .mockResolvedValueOnce(makeRun({ state: RunState.Failed, planVersion: 2 }));
    agentSkillRepo.incrementFailure.mockResolvedValue({ id: "skill-1", repoSlug: "test-repo", utilityScore: 0.1 });
    agentSkillRepo.archiveIfLowUtility.mockRejectedValue(new Error("db unavailable"));
    const svc = new OrchestratorService(deps as never);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "Auth0" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-1", error: "db unavailable" }),
      "Failed to update skill metric",
    );
  });
});
