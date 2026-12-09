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
    name: "unrelated-skill",
    description: "Use when doing something unrelated.",
    taskCategory: "unrelated topic",
    skillMarkdown: "Totally unrelated content with no shared words.",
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

  const executionArtifact = {
    id: "artifact-1",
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
    },
    rawText: '{"outcome":"success"}',
    createdAt: new Date(),
  };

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

describe("DistillationAgent - existingSkillsSummary rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the existing-skills bullet list in the prompt when active skills exist and the novelty gate passes", async () => {
    const deps = buildDeps();
    deps.agentSkillRepo.findActiveByRepo.mockResolvedValue([
      makeSkill({ name: "db-pooling", taskCategory: "database", skillMarkdown: "Use connection pooling." }),
    ]);
    let capturedPrompt = "";
    deps.agentRunner.run.mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return makeDistillationOutput({ shouldPersist: false, reason: "trivial" });
    });

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    expect(capturedPrompt).toContain("[db-pooling] database: Use connection pooling.");
    expect(capturedPrompt).not.toContain("No existing skills.");
  });
});

describe("DistillationAgent - missing required skill fields on persist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("skips persistence and emits reason=missing_required_skill_fields when taskCategory is blank", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight found",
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

  it("skips persistence when skillMarkdown is blank even if taskCategory is present", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight found",
        taskCategory: "auth",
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
});

describe("DistillationAgent - description fallback default", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("falls back to the generated default description when the model omits description", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight found",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT.",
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

  it("falls back to the generated default description when the model's description is whitespace-only", async () => {
    const deps = buildDeps();
    deps.agentRunner.run.mockResolvedValue(
      makeDistillationOutput({
        shouldPersist: true,
        reason: "insight found",
        taskCategory: "auth middleware",
        skillMarkdown: "Use JWT.",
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
});
