import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";

// NOTE: orchestratorService.clarification.test.ts already covers answerQuestions'
// state-validation error, questionId-validation error, the AwaitingPlanApproval
// no-replan path, the HumanClarificationNeeded happy path (no blockers remaining),
// and the max-clarification-iterations-exhausted path. This file fills the
// remaining gaps: the missing-artifact error branches, the "still blocked but
// under the iteration cap" branch, the researched-answers-injection branch
// (exercising maybeResearchAndReplan's humanAnswers passthrough), and the
// empty-answers boundary.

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
    state: RunState.HumanClarificationNeeded,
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

function makeTaskBundle(): TaskBundle {
  return {
    issue: {
      id: "LIN-1",
      title: "Test issue",
      description: "Test description",
      labels: [],
      priority: 0,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/lin-1",
      repoPath: "/tmp",
      allowedPaths: ["src/"],
      protectedPaths: [],
    },
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: [],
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
    getIssue: vi.fn(),
    postComment: vi.fn().mockResolvedValue(undefined),
    getRelatedContext: vi.fn(),
  };

  const githubClient = { getPRDiff: vi.fn(), getDefaultBranch: vi.fn() };

  const repoRegistry = {
    resolveForIssue: vi.fn(),
    resolveWorkingDirectory: vi.fn(),
    validateWorkingDirectory: vi.fn(),
    getRepoByName: vi.fn().mockReturnValue(null),
    getDefaultRepo: vi.fn().mockReturnValue({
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
    plannerAgent,
    dashboardEmitter,
    logger,
  };
}

describe("OrchestratorService.answerQuestions -- additional coverage", () => {
  describe("missing artifacts", () => {
    it("throws when there is no plan artifact at all", async () => {
      const { deps, runRepo, artifactRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      runRepo.findById.mockResolvedValue(makeRun({ state: RunState.AwaitingPlanApproval }));
      artifactRepo.findLatestByType.mockResolvedValue(null);

      await expect(
        svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
      ).rejects.toThrow(/No plan artifact found/);
    });

    it("throws when the state transitions but no TaskBundle artifact exists for re-planning", async () => {
      const { deps, runRepo, artifactRepo, eventRepo } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.HumanClarificationNeeded });
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
      });

      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState.mockResolvedValue(makeRun({ state: RunState.Planning }));
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        if (type === "TaskBundle") return Promise.resolve(null);
        return Promise.resolve(null);
      });

      await expect(
        svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
      ).rejects.toThrow(/No TaskBundle artifact found/);

      // The CLARIFICATION_PROVIDED transition (and the HumanAnswers artifact) should
      // still have been recorded before the TaskBundle lookup fails.
      const eventTypes = getEventTypes(eventRepo);
      expect(eventTypes).toContain("CLARIFICATION_PROVIDED");
    });
  });

  describe("still-blocked path (under the iteration cap)", () => {
    it("transitions back to HumanClarificationNeeded with an incremented iteration count", async () => {
      const { deps, runRepo, artifactRepo, eventRepo, plannerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 2 });
      const plan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
      });
      const taskBundle = makeTaskBundle();
      const newPlan = makePlan({
        planVersion: 3,
        openQuestions: [{ id: "q2", question: "Still unclear?", requiredForExecution: true }],
      });

      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.Planning, planVersion: 2 })) // CLARIFICATION_PROVIDED
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview, planVersion: 3 })) // PLAN_CREATED
        .mockResolvedValueOnce(
          makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 3 }),
        ); // NEEDS_HUMAN_CLARIFICATION
      // runRepo.update() runs right after CLARIFICATION_PROVIDED, so the run it
      // resolves with must reflect the post-transition (Planning) state.
      runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 3 }));

      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        if (type === "TaskBundle")
          return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: taskBundle }));
        return Promise.resolve(null);
      });
      plannerAgent.run.mockResolvedValue(newPlan);

      // Only ONE prior NEEDS_HUMAN_CLARIFICATION event -- below MAX_CLARIFICATION_ITERATIONS (3).
      eventRepo.findByRunId.mockResolvedValue([
        {
          id: "e1",
          runId: "run-1",
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          payloadJson: {},
          createdAt: new Date(),
        },
      ]);

      const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "partial" }]);

      const clarificationEvent = eventRepo.create.mock.calls.find(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType === "NEEDS_HUMAN_CLARIFICATION",
      );
      expect(clarificationEvent).toBeDefined();
      expect(
        (clarificationEvent![0] as { payloadJson: Record<string, unknown> }).payloadJson,
      ).toMatchObject({
        iteration: 2,
        blockingQuestions: [{ id: "q2", question: "Still unclear?" }],
      });

      const eventTypes = eventRepo.create.mock.calls.map(
        (c: unknown[]) => (c[0] as { eventType: string }).eventType,
      );
      expect(eventTypes).not.toContain("CLARIFICATION_EXHAUSTED");
      expect(result.state).toBe(RunState.HumanClarificationNeeded);
    });
  });

  describe("researched-answers injection", () => {
    it("injects prior ResearchedAnswers into the re-plan call alongside human answers", async () => {
      const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.HumanClarificationNeeded });
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
      });
      const taskBundle = makeTaskBundle();
      const newPlan = makePlan({ planVersion: 2, openQuestions: [] });

      runRepo.findById
        .mockResolvedValueOnce(run)
        .mockResolvedValue(makeRun({ state: RunState.PlanReview }));
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.Planning }))
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview }))
        .mockResolvedValueOnce(makeRun({ state: RunState.AwaitingPlanApproval }));
      // runRepo.update() runs right after CLARIFICATION_PROVIDED, so the run it
      // resolves with must reflect the post-transition (Planning) state.
      runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));

      const priorResearched = {
        summary: "Researched prior",
        answers: [
          {
            questionId: "q0",
            question: "Earlier question?",
            answer: "Resolved earlier",
            confidence: "high" as const,
          },
        ],
        completedAt: "2026-01-01T00:00:00Z",
      };

      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        if (type === "TaskBundle")
          return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: taskBundle }));
        if (type === "ResearchedAnswers")
          return Promise.resolve(makeArtifact({ type: "ResearchedAnswers", payloadJson: priorResearched }));
        if (type === "PlanReview")
          return Promise.resolve(
            makeArtifact({
              type: "PlanReview",
              payloadJson: { overallVerdict: "approved", summary: "OK", findings: [] },
            }),
          );
        return Promise.resolve(null);
      });
      plannerAgent.run.mockResolvedValue(newPlan);

      (deps as never as { planReviewerAgent: { run: ReturnType<typeof vi.fn> } }).planReviewerAgent.run.mockResolvedValue(
        { overallVerdict: "approved", summary: "OK", findings: [] },
      );
      (deps as never as { linearClient: { getIssue: ReturnType<typeof vi.fn> } }).linearClient.getIssue.mockResolvedValue(
        {
          id: "LIN-1",
          title: "Test",
          description: "Test",
          branchName: "hidday/lin-1-test",
          labels: [],
          priority: 0,
        },
      );

      await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);

      expect(plannerAgent.run).toHaveBeenCalledWith(
        taskBundle,
        "run-1",
        expect.objectContaining({
          humanAnswers: [{ questionId: "q1", answer: "yes" }],
          researchedAnswers: priorResearched.answers,
          planVersionOverride: 2,
        }),
      );
    });
  });

  describe("answer-researcher integration (via maybeResearchAndReplan)", () => {
    it("runs the answer researcher and injects both researched and already-persisted human answers into the follow-up planner call", async () => {
      const answerResearcherAgent = { run: vi.fn() };
      const { deps, runRepo, artifactRepo, plannerAgent } = buildDeps({ answerResearcherAgent });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.HumanClarificationNeeded });
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
      });
      const taskBundle = makeTaskBundle();
      // Non-blocking open question so maybeResearchAndReplan's initial guard passes.
      const newPlan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q3", question: "Nice to know?", requiredForExecution: false }],
      });
      // After research, the question turns out to matter -- now blocking.
      const revisedPlan = makePlan({
        planVersion: 3,
        openQuestions: [{ id: "q3", question: "Nice to know?", requiredForExecution: true }],
      });

      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.Planning })) // CLARIFICATION_PROVIDED
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview })) // PLAN_CREATED
        .mockResolvedValueOnce(makeRun({ state: RunState.HumanClarificationNeeded })); // NEEDS_HUMAN_CLARIFICATION
      runRepo.update
        .mockResolvedValueOnce(makeRun({ state: RunState.Planning, planVersion: 2 })) // after initial re-plan
        .mockResolvedValueOnce(makeRun({ state: RunState.Planning, planVersion: 3 })); // after research re-plan

      const humanAnswersPayload = {
        answers: [{ questionId: "q1", answer: "yes" }],
        submittedAt: "2026-01-01T00:00:00Z",
      };

      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        if (type === "TaskBundle")
          return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: taskBundle }));
        if (type === "ResearchedAnswers") return Promise.resolve(null);
        if (type === "HumanAnswers")
          return Promise.resolve(makeArtifact({ type: "HumanAnswers", payloadJson: humanAnswersPayload }));
        return Promise.resolve(null);
      });

      plannerAgent.run
        .mockResolvedValueOnce(newPlan) // initial re-plan from the human answers
        .mockResolvedValueOnce(revisedPlan); // re-plan inside maybeResearchAndReplan

      answerResearcherAgent.run.mockResolvedValue({
        summary: "Resolved the nice-to-know question",
        answers: [
          {
            questionId: "q3",
            question: "Nice to know?",
            answer: "Turns out it's required",
            confidence: "high",
            sources: [],
          },
        ],
        completedAt: "2026-01-01T00:00:00Z",
      });

      const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);

      // The researcher receives the already-persisted human answers alongside the plan.
      expect(answerResearcherAgent.run).toHaveBeenCalledWith(newPlan, taskBundle, "run-1", {
        humanAnswers: humanAnswersPayload.answers,
      });

      // The follow-up planner call (inside maybeResearchAndReplan) carries both the
      // researched answers AND the human answers.
      expect(plannerAgent.run).toHaveBeenNthCalledWith(
        2,
        taskBundle,
        "run-1",
        expect.objectContaining({
          previousPlan: newPlan,
          planVersionOverride: 3,
          researchedAnswers: expect.arrayContaining([
            expect.objectContaining({ questionId: "q3", confidence: "high" }),
          ]),
          humanAnswers: humanAnswersPayload.answers,
        }),
      );

      // The revised (now-blocking) question routes back to clarification.
      expect(result.state).toBe(RunState.HumanClarificationNeeded);
    });
  });

  describe("boundary: empty answers array", () => {
    it("accepts an empty answers array for an AwaitingPlanApproval run", async () => {
      const { deps, runRepo, artifactRepo, dashboardEmitter } = buildDeps();
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.AwaitingPlanApproval });
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Optional?", requiredForExecution: false }],
      });

      runRepo.findById.mockResolvedValue(run);
      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        return Promise.resolve(null);
      });

      const result = await svc.answerQuestions("run-1", []);

      expect(artifactRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "HumanAnswers",
          payloadJson: expect.objectContaining({ answers: [] }),
        }),
      );
      expect(dashboardEmitter.emitQuestionsAnswered).toHaveBeenCalledWith("run-1", 0);
      expect(result).toBe(run);
    });
  });

  describe("skill metrics when clarification is exhausted (Failed state)", () => {
    it("increments failure metrics for injected skills, tolerating a non-Error rejection from one of them", async () => {
      const agentSkillRepo = {
        findTopKByRelevance: vi.fn(),
        incrementSuccess: vi.fn(),
        incrementFailure: vi
          .fn()
          .mockResolvedValueOnce({ id: "skill-1" })
          .mockRejectedValueOnce("boom"), // non-Error rejection: exercises the String(err) fallback
        archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
      };
      const { deps, runRepo, artifactRepo, eventRepo, plannerAgent, logger } = buildDeps({
        agentSkillRepo,
      });
      const svc = new OrchestratorService(deps as never);

      const run = makeRun({ state: RunState.HumanClarificationNeeded });
      const plan = makePlan({
        openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }],
      });
      const taskBundle = makeTaskBundle();
      const newPlan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Still required?", requiredForExecution: true }],
      });

      runRepo.findById.mockResolvedValue(run);
      runRepo.updateState
        .mockResolvedValueOnce(makeRun({ state: RunState.Planning })) // CLARIFICATION_PROVIDED
        .mockResolvedValueOnce(makeRun({ state: RunState.PlanReview })) // PLAN_CREATED
        .mockResolvedValueOnce(makeRun({ state: RunState.Failed })); // CLARIFICATION_EXHAUSTED
      runRepo.update.mockResolvedValue(makeRun({ state: RunState.Planning, planVersion: 2 }));

      artifactRepo.findLatestByType.mockImplementation((_: string, type: string) => {
        if (type === "Plan") return Promise.resolve(makeArtifact({ type: "Plan", payloadJson: plan }));
        if (type === "TaskBundle")
          return Promise.resolve(makeArtifact({ type: "TaskBundle", payloadJson: taskBundle }));
        return Promise.resolve(null);
      });
      plannerAgent.run.mockResolvedValue(newPlan);

      // 3 prior NEEDS_HUMAN_CLARIFICATION events (meets MAX_CLARIFICATION_ITERATIONS)
      // plus a SKILL_INJECTION event from the original planning pass.
      eventRepo.findByRunId.mockResolvedValue([
        {
          id: "e1",
          runId: "run-1",
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          payloadJson: {},
          createdAt: new Date(),
        },
        {
          id: "e2",
          runId: "run-1",
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          payloadJson: {},
          createdAt: new Date(),
        },
        {
          id: "e3",
          runId: "run-1",
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          payloadJson: {},
          createdAt: new Date(),
        },
        {
          id: "e4",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1", "skill-2"] },
          createdAt: new Date(),
        },
      ]);

      const result = await svc.answerQuestions("run-1", [
        { questionId: "q1", answer: "still unclear" },
      ]);

      expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
      expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-2");
      expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
      // archiveIfLowUtility only runs for the skill whose incrementFailure resolved.
      expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(1);

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", skillId: "skill-2", error: "boom" }),
        "Failed to update skill metric",
      );

      expect(result.state).toBe(RunState.Failed);
    });
  });
});

function getEventTypes(eventRepo: { create: ReturnType<typeof vi.fn> }): string[] {
  return eventRepo.create.mock.calls.map((c: unknown[]) => (c[0] as { eventType: string }).eventType);
}
