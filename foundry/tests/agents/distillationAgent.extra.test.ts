import { describe, it, expect, vi, beforeEach } from "vitest";
import { DistillationAgent } from "../../src/agents/distillationAgent.js";
import type { Run } from "../../src/domain/types.js";
import { RunState } from "../../src/domain/runState.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueTitle: "Add auth middleware",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Done,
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

function makeSkill(overrides: Record<string, unknown> = {}) {
  return {
    id: "skill-1",
    repoSlug: "test-repo",
    name: "auth-middleware",
    description: "Use when adding or changing auth middleware.",
    taskCategory: "auth middleware",
    skillMarkdown: "Use JWT tokens for auth.",
    successCount: 0,
    failureCount: 0,
    utilityScore: 0.5,
    lastUsedAt: new Date(),
    createdAt: new Date(),
    archivedAt: null,
    ...overrides,
  };
}

function makeDistillationOutput(decision: Record<string, unknown>) {
  return { raw: "raw output", parsed: { stage: "distillation" as const, payload: decision } };
}

function makeExecutionArtifact(payloadJson: Record<string, unknown> = {}) {
  return {
    id: "artifact-exec-1",
    runId: "run-1",
    type: "ExecutionReport" as const,
    version: 1,
    payloadJson: {
      executionVersion: 1,
      summary: "Implemented JWT auth middleware.",
      filesChanged: ["src/middleware/auth.ts"],
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "pass", details: "ok" },
      },
      notes: [],
      prDraftCreated: true,
      score: 0.82,
      scoreRationale: "Implementation matches plan and all checks pass.",
      ...payloadJson,
    },
    rawText: "{}",
    createdAt: new Date(),
  };
}

function buildDeps(overrides: Record<string, unknown> = {}) {
  const agentRunner = { run: vi.fn() };
  const artifactRepo = { findLatestByType: vi.fn(), findByRunId: vi.fn(), create: vi.fn() };
  const agentSkillRepo = {
    findActiveByRepo: vi.fn().mockResolvedValue([]),
    countActiveByRepo: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue(makeSkill({ id: "new-skill-1" })),
    displaceAndCreate: vi.fn().mockResolvedValue({
      newSkill: makeSkill({ id: "new-skill-1" }),
      displacedSkillId: "displaced-skill-1",
    }),
    findById: vi.fn(),
    findLowestUtilityActive: vi.fn(),
    archiveById: vi.fn(),
    findTopKByRelevance: vi.fn().mockResolvedValue([]),
    incrementSuccess: vi.fn(),
    incrementFailure: vi.fn(),
    archiveIfLowUtility: vi.fn(),
  };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn() };
  const config = { MAX_SKILLS_PER_REPO: 5, NOVELTY_SIMILARITY_THRESHOLD: 0.5 };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const executionArtifact = makeExecutionArtifact();
  artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
    if (type === "ExecutionReport") return Promise.resolve(executionArtifact);
    return Promise.resolve(null);
  });

  return { agentRunner, artifactRepo, agentSkillRepo, eventRepo, config, logger, ...overrides };
}

function buildAgent(deps: ReturnType<typeof buildDeps>): DistillationAgent {
  return new DistillationAgent(
    deps.agentRunner as never,
    deps.artifactRepo as never,
    deps.agentSkillRepo as never,
    deps.eventRepo as never,
    deps.config,
    deps.logger as never,
  );
}

describe("DistillationAgent - artifact summarization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("summarizes a valid Plan artifact into the userPrompt instead of the 'no plan' placeholder", async () => {
    const deps = buildDeps();
    const planArtifact = {
      id: "artifact-plan-1",
      runId: "run-1",
      type: "Plan" as const,
      version: 1,
      payloadJson: {
        planVersion: 1,
        summary: "Add JWT auth middleware across all routes.",
        requirementsTraceability: "",
        assumptions: ["Users have existing sessions table"],
        openQuestions: [],
        risks: ["Token expiry edge cases"],
        steps: [{ id: "s1", title: "Add middleware", description: "Validate JWT on each request" }],
        testPlan: "Add integration tests for 401/200 paths",
        confidence: 0.9,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(planArtifact);
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("Add JWT auth middleware across all routes.");
    expect(userPrompt).toContain("Add middleware");
    expect(userPrompt).toContain("Token expiry edge cases");
    expect(userPrompt).not.toContain("No plan artifact available");
  });

  it("falls back to truncated raw JSON when the Plan artifact payload fails schema validation", async () => {
    const deps = buildDeps();
    const malformedPlanArtifact = {
      id: "artifact-plan-2",
      runId: "run-1",
      type: "Plan" as const,
      version: 1,
      payloadJson: { notAValidPlan: true },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(malformedPlanArtifact);
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("notAValidPlan");
  });

  it("renders '_none_' for the execution report's files-changed section when filesChanged is empty", async () => {
    const deps = buildDeps();
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact({ filesChanged: [] }));
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("**Files Changed** (0):\n_none_");
  });

  it("summarizes a valid Remediation artifact into the userPrompt with its resolutions and score", async () => {
    const deps = buildDeps();
    const remediationArtifact = {
      id: "artifact-rem-1",
      runId: "run-1",
      type: "Remediation" as const,
      version: 1,
      payloadJson: {
        reviewId: "rev-1",
        resolution: [
          {
            findingId: "f1",
            status: "accepted",
            action: "Added input sanitization",
            rationale: "Prevents injection",
          },
        ],
        readyForHumanReview: true,
        executionReport: makeExecutionArtifact().payloadJson,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      if (type === "Remediation") return Promise.resolve(remediationArtifact);
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("Remediation Summary");
    expect(userPrompt).toContain("Added input sanitization");
    expect(userPrompt).toContain("Prevents injection");
    expect(userPrompt).toContain("**Ready for human review**: true");
  });

  it("caps a Plan's risks list at 8 bullets and appends an '...and N more' summary line", async () => {
    const deps = buildDeps();
    const planArtifact = {
      id: "artifact-plan-3",
      runId: "run-1",
      type: "Plan" as const,
      version: 1,
      payloadJson: {
        planVersion: 1,
        summary: "Big risky plan.",
        requirementsTraceability: "",
        assumptions: [],
        openQuestions: [],
        risks: Array.from({ length: 10 }, (_, i) => `Risk ${String(i + 1)}`),
        steps: [{ id: "s1", title: "Step 1", description: "Do it" }],
        testPlan: "Run tests",
        confidence: 0.5,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(planArtifact);
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("- …and 2 more");
    expect(userPrompt).toContain("Risk 8");
    expect(userPrompt).not.toContain("Risk 9");
  });

  it("caps a Remediation's resolutions list at 15 and appends an '...and N more' summary line", async () => {
    const deps = buildDeps();
    const remediationArtifact = {
      id: "artifact-rem-2",
      runId: "run-1",
      type: "Remediation" as const,
      version: 1,
      payloadJson: {
        reviewId: "rev-1",
        resolution: Array.from({ length: 17 }, (_, i) => ({
          findingId: `f${String(i + 1)}`,
          status: "accepted" as const,
          action: `Fix ${String(i + 1)}`,
          rationale: "",
        })),
        readyForHumanReview: true,
        executionReport: makeExecutionArtifact().payloadJson,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      if (type === "Remediation") return Promise.resolve(remediationArtifact);
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("- …and 2 more");
    expect(userPrompt).toContain("f15");
    expect(userPrompt).not.toContain("f16");
  });

  it("renders '_none_' for a Plan's steps section when steps is empty", async () => {
    const deps = buildDeps();
    const planArtifact = {
      id: "artifact-plan-4",
      runId: "run-1",
      type: "Plan" as const,
      version: 1,
      payloadJson: {
        planVersion: 1,
        summary: "Empty-steps plan.",
        requirementsTraceability: "",
        assumptions: [],
        openQuestions: [],
        risks: [],
        steps: [],
        testPlan: "N/A",
        confidence: 0.5,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve(planArtifact);
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("**Steps**:\n_none_");
  });

  it("renders '_none_' for a Remediation's resolutions section when resolution is empty", async () => {
    const deps = buildDeps();
    const remediationArtifact = {
      id: "artifact-rem-3",
      runId: "run-1",
      type: "Remediation" as const,
      version: 1,
      payloadJson: {
        reviewId: "rev-1",
        resolution: [],
        readyForHumanReview: false,
        executionReport: makeExecutionArtifact().payloadJson,
      },
      rawText: "{}",
      createdAt: new Date(),
    };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "ExecutionReport") return Promise.resolve(makeExecutionArtifact());
      if (type === "Remediation") return Promise.resolve(remediationArtifact);
      return Promise.resolve(null);
    });
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("**Resolutions**:\n_none_");
  });

  it("includes existing skills in the userPrompt when the active skill pool is non-empty and novelty still passes", async () => {
    const deps = buildDeps();
    const unrelatedSkill = makeSkill({
      taskCategory: "database connection pooling",
      skillMarkdown: "Reuse pg Pool instances across requests to avoid exhausting connections.",
      name: "db-pool-reuse",
    });
    deps.agentSkillRepo.findActiveByRepo.mockResolvedValue([unrelatedSkill]);
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: false, reason: "trivial" }),
    );

    const agent = buildAgent(deps);
    await agent.run(
      "run-1",
      makeRun({ linearIssueTitle: "Add auth middleware", linearIssueDescription: "JWT auth" } as never),
    );

    expect(deps.agentRunner.run).toHaveBeenCalled();
    const userPrompt = (deps.agentRunner.run as ReturnType<typeof vi.fn>).mock.calls[0][1].prompt as string;
    expect(userPrompt).toContain("db-pool-reuse");
    expect(userPrompt).toContain("database connection pooling");
  });
});

describe("DistillationAgent - missing required skill fields", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips persisting and emits missing_required_skill_fields when taskCategory is blank", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight",
        taskCategory: "   ",
        skillMarkdown: "Some markdown",
      }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    expect(deps.agentSkillRepo.create).not.toHaveBeenCalled();
    expect(deps.agentSkillRepo.displaceAndCreate).not.toHaveBeenCalled();
    expect(deps.logger.warn).toHaveBeenCalledWith(
      { runId: "run-1" },
      "Distillation missing taskCategory or skillMarkdown, skipping persist",
    );
    expect(deps.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payloadJson: expect.objectContaining({
          shouldPersist: false,
          reason: "missing_required_skill_fields",
          displacedSkillId: null,
        }),
      }),
    );
  });

  it("skips persisting when skillMarkdown is blank", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight",
        taskCategory: "auth middleware",
        skillMarkdown: "   ",
      }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    expect(deps.agentSkillRepo.create).not.toHaveBeenCalled();
    expect(deps.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        payloadJson: expect.objectContaining({ reason: "missing_required_skill_fields" }),
      }),
    );
  });

  it("skips persisting when both fields are entirely absent", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({ shouldPersist: true, reason: "insight" }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    expect(deps.agentSkillRepo.create).not.toHaveBeenCalled();
    expect(deps.agentSkillRepo.displaceAndCreate).not.toHaveBeenCalled();
  });
});

describe("DistillationAgent - description fallback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("falls back to a generated description when the LLM's description is whitespace-only", async () => {
    const deps = buildDeps();
    deps.agentSkillRepo.countActiveByRepo.mockResolvedValue(0);
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT with RS256.",
        description: "   ",
      }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun({ repo: "test-repo" }));

    expect(deps.agentSkillRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Use when working on auth middleware in test-repo.",
      }),
    );
  });

  it("falls back to a generated description when the LLM omits description entirely", async () => {
    const deps = buildDeps();
    deps.agentSkillRepo.countActiveByRepo.mockResolvedValue(0);
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT with RS256.",
      }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun({ repo: "test-repo" }));

    expect(deps.agentSkillRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        description: "Use when working on auth middleware in test-repo.",
      }),
    );
  });

  it("uses the LLM-provided description verbatim (trimmed) when it is non-blank", async () => {
    const deps = buildDeps();
    deps.agentSkillRepo.countActiveByRepo.mockResolvedValue(0);
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT with RS256.",
        description: "  Use JWT for stateless auth.  ",
      }),
    );

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    expect(deps.agentSkillRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ description: "Use JWT for stateless auth." }),
    );
  });
});
