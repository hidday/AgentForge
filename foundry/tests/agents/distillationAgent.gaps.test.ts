import { describe, it, expect, vi, beforeEach } from "vitest";
import { DistillationAgent } from "../../src/agents/distillationAgent.js";
import type { Run } from "../../src/domain/types.js";
import { RunState } from "../../src/domain/runState.js";

// Covers the remaining uncovered lines in distillationAgent.ts that
// tests/agents/distillationAgent.test.ts does not reach:
//   - line 218: the existingSkillsSummary non-empty branch (every existing
//     test either has an empty active-skill pool, or the one non-empty-pool
//     test trips the earlier novelty gate before reaching this line).
//   - lines 291-306: the "missing taskCategory or skillMarkdown" guard when
//     the model says shouldPersist=true but omits the required fields.
//   - line 314: the description fallback when the model omits (or supplies
//     only whitespace for) the skill description.
//
// Fixture helpers are copied from distillationAgent.test.ts to keep this
// file self-contained; see that file for the general suite and conventions.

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

function makeSkill(overrides: {
  id?: string;
  name?: string | null;
  description?: string | null;
  taskCategory?: string;
  skillMarkdown?: string;
  repoSlug?: string;
  utilityScore?: number;
  successCount?: number;
  failureCount?: number;
  lastUsedAt?: Date;
  archivedAt?: Date | null;
} = {}) {
  return {
    id: overrides.id ?? "skill-1",
    repoSlug: overrides.repoSlug ?? "test-repo",
    name: overrides.name ?? "auth-middleware",
    description: overrides.description ?? "Use when adding or changing auth middleware.",
    taskCategory: overrides.taskCategory ?? "auth middleware",
    skillMarkdown: overrides.skillMarkdown ?? "Use JWT tokens for auth.",
    successCount: overrides.successCount ?? 0,
    failureCount: overrides.failureCount ?? 0,
    utilityScore: overrides.utilityScore ?? 0.5,
    lastUsedAt: overrides.lastUsedAt ?? new Date(),
    createdAt: new Date(),
    archivedAt: overrides.archivedAt ?? null,
  };
}

function makeDistillationOutput(decision: {
  shouldPersist: boolean;
  reason: string;
  skillMarkdown?: string;
  taskCategory?: string;
  name?: string;
  description?: string;
}) {
  return {
    raw: "raw output",
    parsed: {
      stage: "distillation" as const,
      payload: decision,
    },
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
  const config = {
    MAX_SKILLS_PER_REPO: 5,
    // Set very high so a present-but-dissimilar skill pool never trips the
    // novelty gate in these tests — we want to get *past* it to exercise
    // the existingSkillsSummary non-empty branch.
    NOVELTY_SIMILARITY_THRESHOLD: 0.99,
  };
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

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

  return {
    agentRunner,
    artifactRepo,
    agentSkillRepo,
    eventRepo,
    config,
    logger,
    ...overrides,
  };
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

describe("DistillationAgent gaps", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("existingSkillsSummary non-empty branch (line 218)", () => {
    it("renders existing active skills as bullet lines in the LLM prompt when the pool is non-empty and novelty gate passes", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      (deps.agentRunner as { run: ReturnType<typeof vi.fn> }).run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "nothing new here" });
        },
      );
      (deps.agentSkillRepo as { findActiveByRepo: ReturnType<typeof vi.fn> }).findActiveByRepo.mockResolvedValue(
        [
          makeSkill({
            id: "skill-abc",
            name: "db-pooling",
            taskCategory: "database connection pooling",
            skillMarkdown: "Reuse a single pg Pool instance across requests.",
          }),
        ],
      );

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      // Novelty gate must not have fired (threshold is 0.99), so the LLM
      // call happens and the prompt is captured.
      expect(deps.agentRunner.run).toHaveBeenCalledTimes(1);
      expect(capturedPrompt).toContain("[db-pooling] database connection pooling");
      expect(capturedPrompt).toContain("Reuse a single pg Pool instance across requests.");
      expect(capturedPrompt).not.toContain("No existing skills.");
    });
  });

  describe("missing taskCategory/skillMarkdown guard (lines 291-306)", () => {
    it("skips persisting, logs a warning, and emits missing_required_skill_fields when both fields are absent", async () => {
      const deps = buildDeps();
      deps.agentRunner.run.mockResolvedValue(
        makeDistillationOutput({
          shouldPersist: true,
          reason: "insight, but model forgot the fields",
        }),
      );

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(deps.logger.warn).toHaveBeenCalledWith(
        { runId: "run-1" },
        "Distillation missing taskCategory or skillMarkdown, skipping persist",
      );
      expect(deps.agentSkillRepo.create).not.toHaveBeenCalled();
      expect(deps.agentSkillRepo.displaceAndCreate).not.toHaveBeenCalled();
      expect(deps.eventRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: "run-1",
          eventType: "SKILL_DISTILLATION",
          payloadJson: {
            shouldPersist: false,
            reason: "missing_required_skill_fields",
            displacedSkillId: null,
          },
        }),
      );
    });

    it("skips persisting when taskCategory and skillMarkdown are present but whitespace-only", async () => {
      const deps = buildDeps();
      deps.agentRunner.run.mockResolvedValue(
        makeDistillationOutput({
          shouldPersist: true,
          reason: "insight with blank fields",
          taskCategory: "   ",
          skillMarkdown: "   ",
        }),
      );

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(deps.agentSkillRepo.create).not.toHaveBeenCalled();
      expect(deps.eventRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          payloadJson: expect.objectContaining({
            shouldPersist: false,
            reason: "missing_required_skill_fields",
          }),
        }),
      );
    });
  });

  describe("description fallback (line 314)", () => {
    it("falls back to a generated description when the model omits one", async () => {
      const deps = buildDeps();
      deps.agentSkillRepo.countActiveByRepo.mockResolvedValue(0);
      deps.agentRunner.run.mockResolvedValue(
        makeDistillationOutput({
          shouldPersist: true,
          reason: "a real generalizable insight",
          taskCategory: "rate limiting",
          skillMarkdown: "Use a token bucket keyed by user id.",
          // description intentionally omitted
        }),
      );

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun({ repo: "acme-api" }));

      expect(deps.agentSkillRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          repoSlug: "acme-api",
          taskCategory: "rate limiting",
          description: "Use when working on rate limiting in acme-api.",
        }),
      );
    });

    it("falls back to a generated description when the model supplies only whitespace", async () => {
      const deps = buildDeps();
      deps.agentSkillRepo.countActiveByRepo.mockResolvedValue(0);
      deps.agentRunner.run.mockResolvedValue(
        makeDistillationOutput({
          shouldPersist: true,
          reason: "a real generalizable insight",
          taskCategory: "retry logic",
          skillMarkdown: "Use exponential backoff with jitter.",
          description: "   ",
        }),
      );

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun({ repo: "acme-api" }));

      expect(deps.agentSkillRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: "Use when working on retry logic in acme-api.",
        }),
      );
    });

    it("keeps the model's trimmed description when one is meaningfully provided", async () => {
      const deps = buildDeps();
      deps.agentSkillRepo.countActiveByRepo.mockResolvedValue(0);
      deps.agentRunner.run.mockResolvedValue(
        makeDistillationOutput({
          shouldPersist: true,
          reason: "a real generalizable insight",
          taskCategory: "retry logic",
          skillMarkdown: "Use exponential backoff with jitter.",
          description: "  Use when adding retries.  ",
        }),
      );

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun({ repo: "acme-api" }));

      expect(deps.agentSkillRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          description: "Use when adding retries.",
        }),
      );
    });
  });

  describe("field-aware summarizers (summarizePlan, summarizeExecution notes cap, summarizeRemediation)", () => {
    it("renders plan/execution/remediation artifacts into the prompt via the field-aware summarizers, including their 'N more' overflow branches", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "just inspecting the prompt" });
        },
      );

      const planArtifact = {
        id: "artifact-plan",
        runId: "run-1",
        type: "Plan" as const,
        version: 1,
        payloadJson: {
          planVersion: 1,
          summary: "Add rate limiting to the public API.",
          requirementsTraceability: "",
          // 10 assumptions > bulletList's cap of 8, to hit its "and N more" branch.
          assumptions: Array.from({ length: 10 }, (_, i) => `Assumption ${i + 1}`),
          openQuestions: [],
          risks: ["Could throttle legitimate bursty clients"],
          // 14 steps > summarizePlan's slice(0, 12), to hit its "and N more steps" branch.
          steps: Array.from({ length: 14 }, (_, i) => ({
            id: `s${i + 1}`,
            title: `Step ${i + 1}`,
            description: `Do step ${i + 1}`,
          })),
          testPlan: "Hit the endpoint 1000x and assert 429s after the limit.",
          confidence: 0.77,
        },
        rawText: "{}",
        createdAt: new Date(),
      };

      const executionArtifact = {
        id: "artifact-exec",
        runId: "run-1",
        type: "ExecutionReport" as const,
        version: 1,
        payloadJson: {
          executionVersion: 1,
          summary: "Implemented a token-bucket rate limiter.",
          filesChanged: ["src/middleware/rateLimit.ts"],
          checks: {
            lint: { status: "pass", details: "ok" },
            typecheck: { status: "pass", details: "ok" },
            tests: { status: "pass", details: "ok" },
          },
          // 16 notes > bulletList's cap of 15, to hit its "and N more" branch.
          notes: Array.from({ length: 16 }, (_, i) => `Gotcha number ${i + 1}`),
          prDraftCreated: true,
          score: 0.9,
          scoreRationale: "All checks pass; token bucket matches the plan.",
        },
        rawText: "{}",
        createdAt: new Date(),
      };

      const remediationArtifact = {
        id: "artifact-rem",
        runId: "run-1",
        type: "Remediation" as const,
        version: 1,
        payloadJson: {
          reviewId: "rev-1",
          readyForHumanReview: true,
          resolution: [
            {
              findingId: "f1",
              status: "accepted" as const,
              action: "Added a token bucket per API key",
              rationale: "Prevents one client from starving others",
            },
            {
              findingId: "f2",
              status: "rejected" as const,
              action: "No changes made",
              // Empty rationale exercises the "no *why* line" branch.
              rationale: "",
            },
          ],
          executionReport: executionArtifact.payloadJson,
        },
        rawText: "{}",
        createdAt: new Date(),
      };

      deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
        if (type === "Plan") return Promise.resolve(planArtifact);
        if (type === "ExecutionReport") return Promise.resolve(executionArtifact);
        if (type === "Remediation") return Promise.resolve(remediationArtifact);
        return Promise.resolve(null);
      });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      // summarizePlan rendered, including the steps overflow branch.
      expect(capturedPrompt).toContain("Add rate limiting to the public API.");
      expect(capturedPrompt).toContain("…and 2 more steps");
      expect(capturedPrompt).toContain("…and 2 more"); // assumptions bulletList overflow

      // summarizeExecution's notes bulletList overflow branch.
      expect(capturedPrompt).toContain("Gotcha number 1");
      expect(capturedPrompt).toContain("…and 1 more");

      // summarizeRemediation rendered, including the no-rationale branch for f2.
      expect(capturedPrompt).toContain("## Remediation Summary");
      expect(capturedPrompt).toContain("Added a token bucket per API key");
      expect(capturedPrompt).toContain("*why*: Prevents one client from starving others");
      expect(capturedPrompt).toContain("[rejected] f2: No changes made");
    });

    it("renders '_none_' placeholders when the plan has no steps, execution has no filesChanged, and remediation has no resolutions", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "just inspecting the prompt" });
        },
      );

      const planArtifact = {
        id: "artifact-plan-empty",
        runId: "run-1",
        type: "Plan" as const,
        version: 1,
        payloadJson: {
          planVersion: 1,
          summary: "A trivial no-op plan.",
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

      const executionArtifactNoFiles = {
        id: "artifact-exec-empty",
        runId: "run-1",
        type: "ExecutionReport" as const,
        version: 1,
        payloadJson: {
          executionVersion: 1,
          summary: "Investigated but changed nothing.",
          filesChanged: [],
          checks: {
            lint: { status: "pass", details: "ok" },
            typecheck: { status: "pass", details: "ok" },
            tests: { status: "pass", details: "ok" },
          },
          notes: [],
          prDraftCreated: false,
          score: 0.5,
          scoreRationale: "No changes were needed.",
        },
        rawText: "{}",
        createdAt: new Date(),
      };

      const remediationArtifactEmpty = {
        id: "artifact-rem-empty",
        runId: "run-1",
        type: "Remediation" as const,
        version: 1,
        payloadJson: {
          reviewId: "rev-2",
          readyForHumanReview: true,
          resolution: [],
          executionReport: executionArtifactNoFiles.payloadJson,
        },
        rawText: "{}",
        createdAt: new Date(),
      };

      deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
        if (type === "Plan") return Promise.resolve(planArtifact);
        if (type === "ExecutionReport") return Promise.resolve(executionArtifactNoFiles);
        if (type === "Remediation") return Promise.resolve(remediationArtifactEmpty);
        return Promise.resolve(null);
      });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(capturedPrompt).toContain("A trivial no-op plan.");
      expect(capturedPrompt).toContain("**Steps**:\n_none_");
      expect(capturedPrompt).toContain("**Files Changed** (0):\n_none_");
      expect(capturedPrompt).toContain("## Remediation Summary");
      expect(capturedPrompt).toContain("**Resolutions**:\n_none_");
    });
  });

  describe("truncation and overflow branches inside the field-aware summarizers", () => {
    it("truncates over-long summary/testPlan/step fields and renders an empty suffix for <=12 steps with a blank description", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "inspecting" });
        },
      );

      const longSummary = "S".repeat(650);
      const longTestPlan = "T".repeat(450);
      const longStepDescription = "D".repeat(220);

      const planArtifact = {
        id: "artifact-plan-long",
        runId: "run-1",
        type: "Plan" as const,
        version: 1,
        payloadJson: {
          planVersion: 1,
          summary: longSummary,
          requirementsTraceability: "",
          assumptions: [],
          openQuestions: [],
          risks: [],
          // Exactly 2 steps (<=12), so the steps overflow suffix is "".
          steps: [
            { id: "s1", title: "Step one", description: longStepDescription },
            // Empty description exercises the other side of the per-step ternary.
            { id: "s2", title: "Step two", description: "" },
          ],
          testPlan: longTestPlan,
          confidence: 0.6,
        },
        rawText: "{}",
        createdAt: new Date(),
      };

      deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
        if (type === "Plan") return Promise.resolve(planArtifact);
        if (type === "ExecutionReport")
          return Promise.resolve({
            id: "artifact-exec",
            runId: "run-1",
            type: "ExecutionReport" as const,
            version: 1,
            payloadJson: {
              executionVersion: 1,
              summary: "ok",
              filesChanged: [],
              checks: {
                lint: { status: "pass", details: "ok" },
                typecheck: { status: "pass", details: "ok" },
                tests: { status: "pass", details: "ok" },
              },
              notes: [],
              prDraftCreated: true,
              score: 0.8,
              scoreRationale: "fine",
            },
            rawText: "{}",
            createdAt: new Date(),
          });
        return Promise.resolve(null);
      });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      // truncate() actually truncated (ellipsis present, full text absent).
      expect(capturedPrompt).toContain("…");
      expect(capturedPrompt).not.toContain(longSummary);
      expect(capturedPrompt).not.toContain(longTestPlan);
      expect(capturedPrompt).not.toContain(longStepDescription);
      // 2 steps <=12: no "…and N more steps" suffix.
      expect(capturedPrompt).not.toContain("more steps");
      // Step two's blank description means no " — " separator is appended for it.
      expect(capturedPrompt).toContain("2. Step two");
      expect(capturedPrompt).not.toContain("2. Step two —");
    });

    it("adds an overflow suffix when filesChanged exceeds 40 and renders non-pass check statuses with/without details", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "inspecting" });
        },
      );

      const manyFiles = Array.from({ length: 45 }, (_, i) => `src/file-${i}.ts`);

      deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
        if (type === "ExecutionReport")
          return Promise.resolve({
            id: "artifact-exec-overflow",
            runId: "run-1",
            type: "ExecutionReport" as const,
            version: 1,
            payloadJson: {
              executionVersion: 1,
              summary: "Touched a lot of files.",
              filesChanged: manyFiles,
              checks: {
                lint: { status: "pass", details: "ok" },
                typecheck: { status: "fail", details: "2 type errors" },
                // Empty details on a non-pass check exercises the other side
                // of the "status !== pass && details" guard.
                tests: { status: "fail", details: "" },
              },
              notes: [],
              prDraftCreated: true,
              score: 0.4,
              scoreRationale: "Mixed results.",
            },
            rawText: "{}",
            createdAt: new Date(),
          });
        return Promise.resolve(null);
      });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(capturedPrompt).toContain("**Files Changed** (45)");
      expect(capturedPrompt).toContain("…and 5 more");
      expect(capturedPrompt).toContain("typecheck: fail — 2 type errors");
      // Non-pass check with empty details: status shown, no trailing " — ".
      expect(capturedPrompt).toContain("tests: fail");
      expect(capturedPrompt).not.toContain("tests: fail — ");
    });

    it("adds an overflow suffix in the remediation resolutions list when resolution count exceeds 15", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "inspecting" });
        },
      );

      const manyResolutions = Array.from({ length: 17 }, (_, i) => ({
        findingId: `f${i + 1}`,
        status: "accepted" as const,
        action: `Fixed finding ${i + 1}`,
        rationale: "",
      }));

      const execPayload = {
        executionVersion: 1,
        summary: "ok",
        filesChanged: [],
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "pass", details: "ok" },
        },
        notes: [],
        prDraftCreated: true,
        score: 0.9,
        scoreRationale: "all good",
      };

      deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
        if (type === "ExecutionReport")
          return Promise.resolve({
            id: "artifact-exec",
            runId: "run-1",
            type: "ExecutionReport" as const,
            version: 1,
            payloadJson: execPayload,
            rawText: "{}",
            createdAt: new Date(),
          });
        if (type === "Remediation")
          return Promise.resolve({
            id: "artifact-rem-many",
            runId: "run-1",
            type: "Remediation" as const,
            version: 1,
            payloadJson: {
              reviewId: "rev-many",
              readyForHumanReview: true,
              resolution: manyResolutions,
              executionReport: execPayload,
            },
            rawText: "{}",
            createdAt: new Date(),
          });
        return Promise.resolve(null);
      });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(capturedPrompt).toContain("Fixed finding 1");
      expect(capturedPrompt).toContain("…and 2 more");
      // Empty rationale: no "*why*" line appended for these resolutions.
      expect(capturedPrompt).not.toContain("*why*");
    });
  });

  describe("schema-validation-failure fallbacks for malformed artifacts", () => {
    it("falls back to truncated raw JSON when the Plan/ExecutionReport/Remediation artifact payload fails its schema", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "inspecting" });
        },
      );

      const malformedPlan = { notAPlan: "oh no, wrong shape" };
      const malformedExecution = { notAnExecutionReport: true };
      const malformedRemediation = { notARemediation: 123 };

      deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
        if (type === "Plan")
          return Promise.resolve({
            id: "artifact-plan-bad",
            runId: "run-1",
            type: "Plan" as const,
            version: 1,
            payloadJson: malformedPlan,
            rawText: "{}",
            createdAt: new Date(),
          });
        if (type === "ExecutionReport")
          return Promise.resolve({
            id: "artifact-exec-bad",
            runId: "run-1",
            type: "ExecutionReport" as const,
            version: 1,
            payloadJson: malformedExecution,
            rawText: "{}",
            createdAt: new Date(),
          });
        if (type === "Remediation")
          return Promise.resolve({
            id: "artifact-rem-bad",
            runId: "run-1",
            type: "Remediation" as const,
            version: 1,
            payloadJson: malformedRemediation,
            rawText: "{}",
            createdAt: new Date(),
          });
        return Promise.resolve(null);
      });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(capturedPrompt).toContain("oh no, wrong shape");
      expect(capturedPrompt).toContain("notAnExecutionReport");
      expect(capturedPrompt).toContain("## Remediation Summary");
      expect(capturedPrompt).toContain("notARemediation");
    });
  });

  describe("nullish-coalescing defaults for run/skill fields", () => {
    it("falls back to empty strings for a null linearIssueTitle and uses the real description when it is present", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "inspecting" });
        },
      );

      const run = {
        ...makeRun(),
        linearIssueTitle: null,
        linearIssueDescription: "A detailed description used in the task query.",
      } as unknown as Run;

      const agent = buildAgent(deps);
      await expect(agent.run("run-1", run)).resolves.toBeUndefined();

      // "Task Category Hint" falls back to an empty string when
      // linearIssueTitle is null, instead of rendering "null" literally.
      expect(capturedPrompt).toContain("**Task Category Hint**: \n");
      expect(capturedPrompt).not.toContain("**Task Category Hint**: null");
    });

    it("falls back to the skill's taskCategory in the existing-skills summary when the skill has no name", async () => {
      const deps = buildDeps();
      let capturedPrompt = "";
      deps.agentRunner.run.mockImplementation(
        async (_runtime: unknown, opts: { prompt: string }) => {
          capturedPrompt = opts.prompt;
          return makeDistillationOutput({ shouldPersist: false, reason: "inspecting" });
        },
      );
      // Built directly (not via makeSkill) because makeSkill's own
      // `name: overrides.name ?? "auth-middleware"` default would otherwise
      // treat an explicit `null` as "not provided" and mask the branch
      // under test.
      deps.agentSkillRepo.findActiveByRepo.mockResolvedValue([
        {
          ...makeSkill({ id: "skill-no-name" }),
          name: null,
          taskCategory: "caching strategy",
          skillMarkdown: "Cache invalidation is the hard part.",
        },
      ]);

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(capturedPrompt).toContain("[caching strategy] caching strategy:");
      expect(capturedPrompt).not.toContain("[null]");
    });
  });

  describe("non-Error rejection from the agent runner", () => {
    it("stringifies a non-Error rejection value in the warning log instead of reading .message", async () => {
      const deps = buildDeps();
      deps.agentRunner.run.mockRejectedValue({ code: 123 });

      const agent = buildAgent(deps);
      await agent.run("run-1", makeRun());

      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ runId: "run-1", error: "[object Object]" }),
        "Distillation LLM call failed or parse error",
      );
      expect(deps.eventRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          payloadJson: expect.objectContaining({ reason: "parse_error" }),
        }),
      );
    });
  });
});
