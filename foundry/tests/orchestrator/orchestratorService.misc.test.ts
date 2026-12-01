import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import type { Run, Artifact, ArtifactType, RunEventRecord } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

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

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks good.",
    ...overrides,
  };
}

function asArtifact(type: ArtifactType, version: number, payloadJson: unknown): Artifact {
  return {
    id: `artifact-${type}-${version}`,
    runId: "run-1",
    type,
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt: new Date(),
  };
}

interface Store {
  state: RunState;
  run: Run;
  artifacts: Artifact[];
  events: RunEventRecord[];
}

function buildDeps(
  store: Store,
  opts: {
    agentSkillRepo?: boolean;
    distillationAgent?: "ok" | "throw" | "absent";
    resolveMainRepoPath?: string;
    answerResearcherAgent?: boolean;
  } = {},
) {
  const runRepo = {
    findById: vi.fn().mockImplementation(() => Promise.resolve({ ...store.run, state: store.state })),
    findActiveByIssueId: vi.fn(),
    findAll: vi.fn(),
    create: vi.fn(),
    findByIssueId: vi.fn(),
    updateState: vi.fn().mockImplementation((_id: string, state: RunState) => {
      store.state = state;
      return Promise.resolve({ ...store.run, state });
    }),
    update: vi.fn().mockImplementation((_id: string, data: Partial<Run>) => {
      store.run = { ...store.run, ...data };
      return Promise.resolve({ ...store.run, state: store.state });
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockImplementation((params: { type: string; version: number; payloadJson: unknown }) => {
      const a = asArtifact(params.type as ArtifactType, params.version, params.payloadJson);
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
    create: vi.fn().mockImplementation((params: { eventType: string; runId: string; source: string; payloadJson?: unknown }) => {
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
      project: "test-project",
    }),
    getRelatedContext: vi.fn().mockResolvedValue({ blockers: [] }),
    postComment: vi.fn().mockResolvedValue(undefined),
  };

  const githubClient = {
    getPRDiff: vi.fn(),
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
    postRemediationResolutions: vi.fn(),
    postExecutionReportUpdate: vi.fn(),
  };

  const plannerAgent = { run: vi.fn() };
  const planReviewerAgent = { run: vi.fn() };
  const planReviserAgent = { run: vi.fn() };
  const executorAgent = { run: vi.fn() };
  const reviewerAgent = { run: vi.fn() };
  const remediationAgent = { run: vi.fn() };
  const answerResearcherAgent = opts.answerResearcherAgent ? { run: vi.fn() } : undefined;

  const gitService = {
    setupRunWorktree: vi.fn(),
    assertBranch: vi.fn().mockResolvedValue(undefined),
    commitAndPush: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    resolveMainRepoPath: vi.fn().mockReturnValue(opts.resolveMainRepoPath ?? "/tmp/worktree"),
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

  const agentSkillRepo = opts.agentSkillRepo
    ? {
        findTopKByRelevance: vi.fn().mockResolvedValue([]),
        incrementSuccess: vi.fn(),
        incrementFailure: vi.fn(),
        archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
      }
    : undefined;

  const distillationAgent =
    opts.distillationAgent === "absent"
      ? undefined
      : {
          run:
            opts.distillationAgent === "throw"
              ? vi.fn().mockRejectedValue(new Error("distillation blew up"))
              : vi.fn().mockResolvedValue(undefined),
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
      answerResearcherAgent,
      agentSkillRepo,
      distillationAgent,
      logger,
      dashboardEmitter,
    },
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    githubClient,
    gitService,
    plannerAgent,
    planReviewerAgent,
    planReviserAgent,
    answerResearcherAgent,
    agentSkillRepo,
    distillationAgent,
    logger,
  };
}

describe("OrchestratorService getters", () => {
  it("expose the injected repositories and linear client", () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun(),
      artifacts: [],
      events: [],
    };
    const { deps } = buildDeps(store, { agentSkillRepo: true });
    const svc = new OrchestratorService(deps as never);

    expect(svc.getRunRepo()).toBe(deps.runRepo);
    expect(svc.getArtifactRepo()).toBe(deps.artifactRepo);
    expect(svc.getEventRepo()).toBe(deps.eventRepo);
    expect(svc.getAgentSkillRepo()).toBe(deps.agentSkillRepo);
    expect(svc.getLinearClient()).toBe(deps.linearClient);
  });

  it("getAgentSkillRepo returns undefined when none was injected", () => {
    const store: Store = { state: RunState.Todo, run: makeRun(), artifacts: [], events: [] };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });
});

describe("OrchestratorService.runPlanReview / answerQuestions artifact guards", () => {
  it("runPlanReview throws when no Plan artifact exists", async () => {
    const store: Store = {
      state: RunState.PlanReview,
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.runPlanReview("run-1")).rejects.toThrow(/No plan artifact found/);
  });

  it("answerQuestions throws when no Plan artifact exists", async () => {
    const store: Store = {
      state: RunState.HumanClarificationNeeded,
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.answerQuestions("run-1", [])).rejects.toThrow(/No plan artifact found/);
  });

  it("answerQuestions throws when no TaskBundle artifact exists after clarification is provided", async () => {
    const store: Store = {
      state: RunState.HumanClarificationNeeded,
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [
        asArtifact(
          "Plan",
          1,
          makePlan({
            openQuestions: [{ id: "q1", question: "env?", requiredForExecution: true }],
          }),
        ),
      ],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "prod" }]),
    ).rejects.toThrow(/No TaskBundle artifact found/);
  });

  it("loops back to HumanClarificationNeeded (without failing) when still blocked and under the iteration cap", async () => {
    const store: Store = {
      state: RunState.HumanClarificationNeeded,
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact(
          "Plan",
          1,
          makePlan({
            openQuestions: [{ id: "q1", question: "env?", requiredForExecution: true }],
          }),
        ),
        asArtifact("TaskBundle", 1, {
          issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
          repo: {
            name: "test-repo",
            defaultBranch: "main",
            workingBranch: "ai/run-1",
            repoPath: "/tmp/worktree",
            allowedPaths: [],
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
        }),
      ],
      // Only one prior NEEDS_HUMAN_CLARIFICATION event -- below MAX_CLARIFICATION_ITERATIONS (3)
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          payloadJson: {},
          createdAt: new Date(),
        },
      ],
    };
    const { deps, plannerAgent, logger } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "still unclear", requiredForExecution: true }],
      }),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "prod" }]);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.anything(),
      "Clarification exhausted — run failed",
    );
  });
});

describe("OrchestratorService.approveHumanReview", () => {
  it("runs distillation, approves, and transitions to Done (cleans up the worktree when it differs from the main repo)", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/tmp/worktree-xyz" }),
      artifacts: [],
      events: [],
    };
    const { deps, distillationAgent, gitService, linearClient } = buildDeps(store, {
      distillationAgent: "ok",
      resolveMainRepoPath: "/tmp/main-repo",
    });

    const svc = new OrchestratorService(deps as never);
    const result = await svc.approveHumanReview("run-1");

    expect(distillationAgent!.run).toHaveBeenCalledWith("run-1", expect.objectContaining({ id: "run-1" }));
    expect(result.state).toBe(RunState.Done);
    expect(gitService.removeWorktree).toHaveBeenCalledWith("/tmp/main-repo", "/tmp/worktree-xyz");
    expect(linearClient.postComment).toHaveBeenCalledWith(
      "LIN-1",
      "Human review approved. Run is **Done**.",
    );
  });

  it("does not clean up the worktree when it IS the main repo path", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview, workingDirectory: "/repo/main" }),
      artifacts: [],
      events: [],
    };
    const { deps, gitService } = buildDeps(store, {
      distillationAgent: "ok",
      resolveMainRepoPath: "/repo/main",
    });

    const svc = new OrchestratorService(deps as never);
    await svc.approveHumanReview("run-1");

    expect(gitService.removeWorktree).not.toHaveBeenCalled();
  });

  it("continues when distillationAgent is not configured", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [],
    };
    const { deps } = buildDeps(store, { distillationAgent: "absent" });
    const svc = new OrchestratorService(deps as never);
    const result = await svc.approveHumanReview("run-1");
    expect(result.state).toBe(RunState.Done);
  });

  it("swallows a distillation failure (best-effort) and still completes the run", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [],
    };
    const { deps, logger } = buildDeps(store, { distillationAgent: "throw" });
    const svc = new OrchestratorService(deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "distillation blew up" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });
});

describe("OrchestratorService buildTaskBundle (via startRun)", () => {
  it("uses the remote GitHub default branch when it differs from the configured one", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo, planVersion: 1 }),
      artifacts: [],
      events: [],
    };
    const { deps, githubClient, logger, plannerAgent } = buildDeps(store);
    (githubClient.getDefaultBranch as ReturnType<typeof vi.fn>).mockResolvedValue("develop");
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({ openQuestions: [{ id: "q1", question: "x", requiredForExecution: true }] }),
    );

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanning("run-1").catch(() => undefined); // runPlanning requires Planning state; see below

    // Use the real entry point that actually triggers buildTaskBundle for this run:
    // directly invoke via rejectPlan-like flow is overkill -- runPlanning already
    // calls buildTaskBundle unconditionally before touching state.
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", config: "main", remote: "develop" }),
      "Config defaultBranch differs from GitHub, using remote value",
    );
  });

  it("falls back to the configured default branch when GitHub lookup throws", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo, planVersion: 1 }),
      artifacts: [],
      events: [],
    };
    const { deps, githubClient, logger } = buildDeps(store);
    (githubClient.getDefaultBranch as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("GitHub unavailable"),
    );

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanning("run-1").catch(() => undefined);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "test-repo", error: "GitHub unavailable" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
  });
});

describe("OrchestratorService.formatExecutionReportComment branches (via runExecution)", () => {
  it("collapses the file list into a <details> block when more than 8 files changed, and omits notes when empty", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, linearClient, artifactRepo, planReviewerAgent } = buildDeps(store);
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    const report = makeExecutionReport({
      filesChanged: manyFiles,
      notes: [],
      checks: {
        lint: { status: "fail", details: "lint issue" },
        typecheck: { status: "skip", details: "n/a" },
        tests: { status: "pass", details: "ok" },
      },
    });
    (deps.executorAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      await artifactRepo.create({
        runId: "run-1",
        type: "ExecutionReport",
        version: 1,
        payloadJson: report,
        rawText: "{}",
      });
      return { report, prNumber: 7 };
    });
    (deps.reviewerAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const review = {
        reviewId: "rev-1",
        summary: "ok",
        findings: [],
        overallVerdict: "approved" as const,
      };
      await artifactRepo.create({
        runId: "run-1",
        type: "Review",
        version: 1,
        payloadJson: review,
        rawText: "{}",
      });
      return review;
    });
    void planReviewerAgent;

    const svc = new OrchestratorService(deps as never);
    // The execution report comment is posted before the review/markReady lane
    // runs; a failing lint check later trips markReady's green-checks policy,
    // which is irrelevant to what this test is verifying (comment formatting).
    await svc.runExecution("run-1").catch(() => undefined);

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[1] as string).includes("Execution Report"),
    )?.[1] as string;

    expect(comment).toContain("<details>");
    expect(comment).toContain("Files changed (9)");
    expect(comment).not.toContain("### Notes");
    expect(comment).toContain(":x:"); // fail icon
    expect(comment).toContain(":heavy_minus_sign:"); // skip icon
  });

  it("omits the files-changed section entirely when no files changed", async () => {
    const store: Store = {
      state: RunState.Implementing,
      run: makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, linearClient, artifactRepo } = buildDeps(store);
    const report = makeExecutionReport({ filesChanged: [], notes: ["a note"] });
    (deps.executorAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      await artifactRepo.create({
        runId: "run-1",
        type: "ExecutionReport",
        version: 1,
        payloadJson: report,
        rawText: "{}",
      });
      return { report, prNumber: 7 };
    });
    (deps.reviewerAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const review = {
        reviewId: "rev-1",
        summary: "ok",
        findings: [],
        overallVerdict: "approved" as const,
      };
      await artifactRepo.create({
        runId: "run-1",
        type: "Review",
        version: 1,
        payloadJson: review,
        rawText: "{}",
      });
      return review;
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runExecution("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[1] as string).includes("Execution Report"),
    )?.[1] as string;

    expect(comment).not.toContain("Files changed");
    expect(comment).toContain("### Notes");
    expect(comment).toContain("a note");
  });
});

describe("OrchestratorService skill retrieval and metrics", () => {
  it("retrieveSkillsForPlanning returns [] and skips event creation when agentSkillRepo is not configured", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo, planVersion: 1 }),
      artifacts: [],
      events: [],
    };
    const { deps, eventRepo, plannerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan());

    const svc = new OrchestratorService(deps as never);
    await svc.retryRun("run-1").catch(() => undefined);

    const eventTypes = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.map(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType,
    );
    expect(eventTypes).not.toContain("SKILL_INJECTION");
  });

  it("retrieveSkillsForPlanning records a SKILL_INJECTION event when relevant skills are found", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({
        state: RunState.Todo,
        planVersion: 1,
        linearIssueTitle: "Fix the bug",
      }),
      artifacts: [],
      events: [],
    };
    const { deps, eventRepo, agentSkillRepo, plannerAgent } = buildDeps(store, {
      agentSkillRepo: true,
    });
    (agentSkillRepo!.findTopKByRelevance as ReturnType<typeof vi.fn>).mockResolvedValue([
      {
        id: "skill-1",
        repoSlug: "test-repo",
        name: "Skill 1",
        description: "d",
        taskCategory: "bugfix",
        skillMarkdown: "# skill",
        utilityScore: 0.5,
        lastUsedAt: new Date(),
      },
    ]);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan());

    const svc = new OrchestratorService(deps as never);
    await svc.retryRun("run-1").catch(() => undefined);

    const injectionEvent = (eventRepo.create as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[0] as { eventType: string }).eventType === "SKILL_INJECTION",
    );
    expect(injectionEvent).toBeDefined();
    expect(
      (injectionEvent![0] as { payloadJson: { skillIds: string[] } }).payloadJson.skillIds,
    ).toEqual(["skill-1"]);
    expect(agentSkillRepo!.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      expect.stringContaining("Fix the bug"),
      expect.any(Number),
    );
  });

  it("updateSkillMetrics is a no-op when agentSkillRepo is not configured, even on a Done transition", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [],
    };
    const { deps } = buildDeps(store);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.approveHumanReview("run-1")).resolves.toBeDefined();
  });

  it("updateSkillMetrics is a no-op when there are no SKILL_INJECTION events for the run", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [],
    };
    const { deps, agentSkillRepo } = buildDeps(store, { agentSkillRepo: true });
    const svc = new OrchestratorService(deps as never);
    await svc.approveHumanReview("run-1");
    expect(agentSkillRepo!.incrementSuccess).not.toHaveBeenCalled();
  });

  it("increments success and archives low-utility skills on a Done transition", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1", "skill-2"] },
          createdAt: new Date(),
        },
        {
          id: "e2",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-2"] }, // duplicate -- should be deduped
          createdAt: new Date(),
        },
      ],
    };
    const { deps, agentSkillRepo } = buildDeps(store, { agentSkillRepo: true });
    (agentSkillRepo!.incrementSuccess as ReturnType<typeof vi.fn>).mockImplementation((id: string) =>
      Promise.resolve({
        id,
        repoSlug: "test-repo",
        name: "n",
        description: "d",
        taskCategory: "c",
        skillMarkdown: "m",
        successCount: 1,
        failureCount: 0,
        utilityScore: 0.5,
        lastUsedAt: new Date(),
        createdAt: new Date(),
        archivedAt: null,
      }),
    );

    const svc = new OrchestratorService(deps as never);
    await svc.approveHumanReview("run-1");

    expect(agentSkillRepo!.incrementSuccess).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo!.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(agentSkillRepo!.incrementSuccess).toHaveBeenCalledWith("skill-2");
    expect(agentSkillRepo!.archiveIfLowUtility).toHaveBeenCalledTimes(2);
  });

  it("increments failure counts and archives on a Failed transition when the metric update succeeds", async () => {
    const store: Store = {
      state: RunState.HumanClarificationNeeded,
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [
        asArtifact(
          "Plan",
          1,
          makePlan({ openQuestions: [{ id: "q1", question: "x", requiredForExecution: true }] }),
        ),
        asArtifact("TaskBundle", 1, {
          issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
          repo: {
            name: "test-repo",
            defaultBranch: "main",
            workingBranch: "ai/run-1",
            repoPath: "/tmp/worktree",
            allowedPaths: [],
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
        }),
      ],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-ok"] },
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
          eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
          source: "planner-agent",
          payloadJson: {},
          createdAt: new Date(),
        },
      ],
    };
    const { deps, agentSkillRepo } = buildDeps(store, { agentSkillRepo: true });
    (agentSkillRepo!.incrementFailure as ReturnType<typeof vi.fn>).mockResolvedValue({
      id: "skill-ok",
      repoSlug: "test-repo",
      name: "n",
      description: "d",
      taskCategory: "c",
      skillMarkdown: "m",
      successCount: 0,
      failureCount: 1,
      utilityScore: 0.1,
      lastUsedAt: new Date(),
      createdAt: new Date(),
      archivedAt: null,
    });
    (deps.plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "still unresolved", requiredForExecution: true }],
      }),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "x" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo!.incrementFailure).toHaveBeenCalledWith("skill-ok");
    expect(agentSkillRepo!.archiveIfLowUtility).toHaveBeenCalledTimes(1);
  });

  it("increments failure counts on a Failed transition, and logs a warning when the metric update itself throws", async () => {
    const store: Store = {
      state: RunState.HumanClarificationNeeded,
      run: makeRun({ state: RunState.HumanClarificationNeeded }),
      artifacts: [],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-err"] },
          createdAt: new Date(),
        },
      ],
    };
    const { deps, agentSkillRepo, logger } = buildDeps(store, { agentSkillRepo: true });
    (agentSkillRepo!.incrementFailure as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("db unavailable"),
    );

    const svc = new OrchestratorService(deps as never);
    // Drive the run to Failed deterministically via answerQuestions hitting
    // MAX_CLARIFICATION_ITERATIONS (3 prior NEEDS_HUMAN_CLARIFICATION events),
    // which is the one public path that reaches CLARIFICATION_EXHAUSTED -> Failed.
    store.events.push({
      id: "e2",
      runId: "run-1",
      eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
      source: "planner-agent",
      payloadJson: {},
      createdAt: new Date(),
    });
    store.events.push({
      id: "e3",
      runId: "run-1",
      eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
      source: "planner-agent",
      payloadJson: {},
      createdAt: new Date(),
    });
    store.events.push({
      id: "e4",
      runId: "run-1",
      eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
      source: "planner-agent",
      payloadJson: {},
      createdAt: new Date(),
    });
    store.artifacts.push(
      asArtifact(
        "Plan",
        1,
        makePlan({ openQuestions: [{ id: "q1", question: "x", requiredForExecution: true }] }),
      ),
      asArtifact("TaskBundle", 1, {
        issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
        repo: {
          name: "test-repo",
          defaultBranch: "main",
          workingBranch: "ai/run-1",
          repoPath: "/tmp/worktree",
          allowedPaths: [],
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
      }),
    );
    (deps.plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "still unresolved", requiredForExecution: true }],
      }),
    );

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "x" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(agentSkillRepo!.incrementFailure).toHaveBeenCalledWith("skill-err");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-err", error: "db unavailable" }),
      "Failed to update skill metric",
    );
  });
});

describe("OrchestratorService.maybeResearchAndReplan (via rejectPlan)", () => {
  it("forwards prior human answers to both the researcher and the re-planner", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 1 }),
      artifacts: [
        asArtifact(
          "Plan",
          1,
          makePlan({ openQuestions: [{ id: "q1", question: "x?", requiredForExecution: false }] }),
        ),
        asArtifact("HumanAnswers", 1, { answers: [{ questionId: "q1", answer: "yes" }] }),
      ],
      events: [],
    };
    const { deps, plannerAgent, answerResearcherAgent, planReviewerAgent } = buildDeps(store, {
      answerResearcherAgent: true,
    });
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "x?", requiredForExecution: false }],
      }),
    );
    (answerResearcherAgent!.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      summary: "researched",
      answers: [
        { questionId: "q1", question: "x?", answer: "researched-answer", confidence: "high" },
      ],
      completedAt: new Date().toISOString(),
    });
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });

    const svc = new OrchestratorService(deps as never);
    await svc.rejectPlan("run-1");

    expect(answerResearcherAgent!.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "run-1",
      { humanAnswers: [{ questionId: "q1", answer: "yes" }] },
    );
    // The re-plan after research should also carry the human answers forward.
    const plannerCalls = (plannerAgent.run as ReturnType<typeof vi.fn>).mock.calls;
    const researchReplanCall = plannerCalls.find(
      (c: unknown[]) => (c[2] as { researchedAnswers?: unknown })?.researchedAnswers,
    );
    expect(researchReplanCall?.[2]).toMatchObject({
      humanAnswers: [{ questionId: "q1", answer: "yes" }],
    });
  });
});

describe("OrchestratorService.rejectPlan iterate-mode context forwarding", () => {
  it("forwards prior researchedAnswers and planReviewFindings from loadReplanContext to the planner", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 }),
      artifacts: [
        asArtifact("Plan", 2, makePlan({ planVersion: 2 })),
        asArtifact("ResearchedAnswers", 1, {
          summary: "s",
          answers: [
            { questionId: "q1", question: "q?", answer: "a", confidence: "medium" },
          ],
          completedAt: new Date().toISOString(),
        }),
        asArtifact("PlanReview", 1, {
          reviewId: "pr-1",
          summary: "needs work",
          findings: [
            { id: "f1", severity: "important", title: "t", details: "d", type: "gap" },
          ],
          overallVerdict: "changes_requested",
        }),
      ],
      events: [],
    };
    const { deps, plannerAgent, planReviewerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan({ planVersion: 3 }));
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-2",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });

    const svc = new OrchestratorService(deps as never);
    await svc.rejectPlan("run-1", "please revisit", "api", "iterate");

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        researchedAnswers: [
          expect.objectContaining({ questionId: "q1", answer: "a" }),
        ],
        planReviewFindings: expect.objectContaining({ summary: "needs work" }),
      }),
    );
  });

  it("pauses for human clarification again when the re-plan after rejection still has blocking questions", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 }),
      artifacts: [asArtifact("Plan", 2, makePlan({ planVersion: 2 }))],
      events: [],
    };
    const { deps, plannerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(
      makePlan({
        planVersion: 3,
        openQuestions: [{ id: "q1", question: "still unclear", requiredForExecution: true }],
      }),
    );

    const svc = new OrchestratorService(deps as never);
    const result = await svc.rejectPlan("run-1", "needs more info");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
  });
});

describe("OrchestratorService additional branch coverage", () => {
  it("requireRun throws 'Run not found' when the repository returns null", async () => {
    const store: Store = { state: RunState.Todo, run: makeRun(), artifacts: [], events: [] };
    const { deps, runRepo } = buildDeps(store);
    runRepo.findById.mockResolvedValue(null);
    const svc = new OrchestratorService(deps as never);
    await expect(svc.runPlanning("missing-run")).rejects.toThrow(/Run not found: missing-run/);
  });

  it("approveHumanReview stringifies a non-Error thrown by distillation", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [],
    };
    const { deps, logger } = buildDeps(store, { distillationAgent: "ok" });
    (deps.distillationAgent!.run as ReturnType<typeof vi.fn>).mockRejectedValue("plain string failure");

    const svc = new OrchestratorService(deps as never);
    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", error: "plain string failure" }),
      "Distillation agent failed (best-effort, ignoring)",
    );
  });

  it("buildTaskBundle stringifies non-Error failures from GitHub and Linear", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({ state: RunState.Todo, planVersion: 1 }),
      artifacts: [],
      events: [],
    };
    const { deps, githubClient, linearClient, logger } = buildDeps(store);
    (githubClient.getDefaultBranch as ReturnType<typeof vi.fn>).mockRejectedValue("github down");
    (linearClient.getRelatedContext as ReturnType<typeof vi.fn>).mockRejectedValue("linear down");

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanning("run-1").catch(() => undefined);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "github down" }),
      "Failed to resolve default branch from GitHub, falling back to config value",
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "linear down" }),
      "Failed to fetch related Linear context; proceeding without it",
    );
  });

  it("formatPlanComment includes a Risks section when the plan has risks", async () => {
    const store: Store = {
      state: RunState.PlanReview,
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact("Plan", 1, makePlan({ risks: ["Could break prod"] }))],
      events: [],
    };
    const { deps, planReviewerAgent, linearClient } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[1] as string).includes("AI Plan"),
    )?.[1] as string;
    expect(comment).toContain("**Risks:**");
    expect(comment).toContain("Could break prod");
  });

  it("formatPlanReviewComment includes the affected step id when a finding has one", async () => {
    const store: Store = {
      state: RunState.PlanReview,
      run: makeRun({ state: RunState.PlanReview }),
      artifacts: [asArtifact("Plan", 1, makePlan())],
      events: [],
    };
    const { deps, planReviewerAgent, linearClient, planReviserAgent } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "needs work",
      findings: [
        {
          id: "f1",
          severity: "important",
          type: "gap",
          affectedStepId: "s1",
          title: "Missing detail",
          details: "d",
        },
      ],
      overallVerdict: "changes_requested",
    });
    (planReviserAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "pr-1",
        dispositions: [],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runPlanReview("run-1");

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[1] as string).includes("AI Plan Review"),
    )?.[1] as string;
    expect(comment).toContain("(step s1)");
  });

  it("formatCodeReviewComment omits the line reference when a finding has no lineHint", async () => {
    const store: Store = {
      state: RunState.AIReview,
      run: makeRun({ state: RunState.AIReview, prNumber: 11 }),
      artifacts: [
        asArtifact("Plan", 1, makePlan()),
        asArtifact("ExecutionReport", 1, makeExecutionReport()),
      ],
      events: [],
    };
    const { deps, linearClient, artifactRepo } = buildDeps(store);
    (deps.githubSync.postReviewFindings as ReturnType<typeof vi.fn>).mockResolvedValue(new Map());
    (deps.reviewerAgent.run as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      const review = {
        reviewId: "rev-1",
        summary: "s",
        findings: [
          {
            id: "f1",
            severity: "important" as const,
            type: "bug",
            file: "src/a.ts",
            title: "Bug",
            details: "d",
          },
        ],
        overallVerdict: "changes_requested" as const,
      };
      await artifactRepo.create({
        runId: "run-1",
        type: "Review",
        version: 1,
        payloadJson: review,
        rawText: "{}",
      });
      return review;
    });
    (deps.remediationAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "rev-1",
      resolution: [],
      readyForHumanReview: true,
      executionReport: makeExecutionReport({ executionVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runReview("run-1").catch(() => undefined);

    const comment = (linearClient.postComment as ReturnType<typeof vi.fn>).mock.calls.find(
      (c: unknown[]) => (c[1] as string).includes("AI Code Review"),
    )?.[1] as string;
    expect(comment).toContain("(src/a.ts)");
    expect(comment).not.toMatch(/src\/a\.ts:\d/);
  });

  it("retrieveSkillsForPlanning falls back to empty strings for a null title and description", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({
        state: RunState.Todo,
        planVersion: 1,
        linearIssueTitle: null,
        linearIssueDescription: null,
      }),
      artifacts: [],
      events: [],
    };
    const { deps, agentSkillRepo, plannerAgent } = buildDeps(store, { agentSkillRepo: true });
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan());

    const svc = new OrchestratorService(deps as never);
    await svc.retryRun("run-1").catch(() => undefined);

    expect(agentSkillRepo!.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      " ",
      expect.any(Number),
    );
  });

  it("retrieveSkillsForPlanning slices a present description into the relevance query", async () => {
    const store: Store = {
      state: RunState.Todo,
      run: makeRun({
        state: RunState.Todo,
        planVersion: 1,
        linearIssueTitle: "Title",
        linearIssueDescription: "A".repeat(300),
      }),
      artifacts: [],
      events: [],
    };
    const { deps, agentSkillRepo, plannerAgent } = buildDeps(store, { agentSkillRepo: true });
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan());

    const svc = new OrchestratorService(deps as never);
    await svc.retryRun("run-1").catch(() => undefined);

    const query = (agentSkillRepo!.findTopKByRelevance as ReturnType<typeof vi.fn>).mock
      .calls[0][1] as string;
    expect(query).toBe("Title " + "A".repeat(200));
  });

  it("updateSkillMetrics treats a missing skillIds field as an empty list", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: {},
          createdAt: new Date(),
        },
      ],
    };
    const { deps, agentSkillRepo } = buildDeps(store, { agentSkillRepo: true });
    const svc = new OrchestratorService(deps as never);
    await svc.approveHumanReview("run-1");
    expect(agentSkillRepo!.incrementSuccess).not.toHaveBeenCalled();
  });

  it("updateSkillMetrics stringifies a non-Error thrown while updating a skill metric", async () => {
    const store: Store = {
      state: RunState.ReadyForHumanReview,
      run: makeRun({ state: RunState.ReadyForHumanReview }),
      artifacts: [],
      events: [
        {
          id: "e1",
          runId: "run-1",
          eventType: "SKILL_INJECTION",
          source: "orchestrator",
          payloadJson: { skillIds: ["skill-1"] },
          createdAt: new Date(),
        },
      ],
    };
    const { deps, agentSkillRepo, logger } = buildDeps(store, { agentSkillRepo: true });
    (agentSkillRepo!.incrementSuccess as ReturnType<typeof vi.fn>).mockRejectedValue("db exploded");

    const svc = new OrchestratorService(deps as never);
    await svc.approveHumanReview("run-1");

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-1", error: "db exploded" }),
      "Failed to update skill metric",
    );
  });

  it("rejectPlan in 'fresh' mode skips loadReplanContext entirely (previousPlan omitted)", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval, planVersion: 2 }),
      artifacts: [asArtifact("Plan", 2, makePlan({ planVersion: 2 }))],
      events: [],
    };
    const { deps, plannerAgent, planReviewerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan({ planVersion: 3 }));
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });

    const svc = new OrchestratorService(deps as never);
    await svc.rejectPlan("run-1", "start over", "api", "fresh");

    const plannerCall = (plannerAgent.run as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(plannerCall[2]).not.toHaveProperty("previousPlan");
  });

  it("answerQuestions forwards prior researched answers alongside the new human answers", async () => {
    const store: Store = {
      state: RunState.HumanClarificationNeeded,
      run: makeRun({ state: RunState.HumanClarificationNeeded, planVersion: 1 }),
      artifacts: [
        asArtifact(
          "Plan",
          1,
          makePlan({ openQuestions: [{ id: "q1", question: "x?", requiredForExecution: true }] }),
        ),
        asArtifact("TaskBundle", 1, {
          issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
          repo: {
            name: "test-repo",
            defaultBranch: "main",
            workingBranch: "ai/run-1",
            repoPath: "/tmp/worktree",
            allowedPaths: [],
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
        }),
        asArtifact("ResearchedAnswers", 1, {
          summary: "s",
          answers: [{ questionId: "q1", question: "x?", answer: "prior", confidence: "low" }],
          completedAt: new Date().toISOString(),
        }),
      ],
      events: [],
    };
    const { deps, plannerAgent, planReviewerAgent } = buildDeps(store);
    (plannerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue(makePlan({ planVersion: 2 }));
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "ok",
      findings: [],
      overallVerdict: "approved",
    });

    const svc = new OrchestratorService(deps as never);
    await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]);

    expect(plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        humanAnswers: [{ questionId: "q1", answer: "yes" }],
        researchedAnswers: [
          expect.objectContaining({ questionId: "q1", answer: "prior" }),
        ],
      }),
    );
  });

  it("runManualPlanRevision calls runPlanRevision with undefined opts when no operator note is given", async () => {
    const store: Store = {
      state: RunState.AwaitingPlanApproval,
      run: makeRun({ state: RunState.AwaitingPlanApproval }),
      artifacts: [asArtifact("Plan", 1, makePlan()), asArtifact("PlanReview", 1, {
        reviewId: "pr-1",
        summary: "ok",
        findings: [],
        overallVerdict: "approved",
      })],
      events: [],
    };
    const { deps, planReviewerAgent, planReviserAgent } = buildDeps(store);
    (planReviewerAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      reviewId: "pr-1",
      summary: "needs work",
      findings: [],
      overallVerdict: "changes_requested",
    });
    (planReviserAgent.run as ReturnType<typeof vi.fn>).mockResolvedValue({
      revision: {
        originalPlanVersion: 1,
        revisedPlanVersion: 2,
        reviewId: "pr-1",
        dispositions: [],
      },
      revisedPlan: makePlan({ planVersion: 2 }),
    });

    const svc = new OrchestratorService(deps as never);
    await svc.runManualPlanRevision("run-1");

    expect(planReviserAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      "run-1",
      undefined,
    );
  });
});
