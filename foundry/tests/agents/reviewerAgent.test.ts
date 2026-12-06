import { describe, it, expect, vi } from "vitest";
import { ReviewerAgent } from "../../src/agents/reviewerAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";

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
      repoPath: "/tmp/repo",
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

function makePlan(): Plan {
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
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented things.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "42 tests passed" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.8,
    scoreRationale: "Implementation looks solid.",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-001",
    summary: "Found a couple of issues.",
    findings: [
      {
        id: "f1",
        severity: "blocker",
        type: "bug",
        file: "src/foo.ts",
        lineHint: 12,
        title: "Missing null check",
        details: "Will throw if foo is null",
      },
      {
        id: "f2",
        severity: "important",
        type: "bug",
        file: "src/bar.ts",
        title: "Unhandled rejection",
        details: "Promise is never caught",
      },
      {
        id: "f3",
        severity: "important",
        type: "bug",
        file: "src/baz.ts",
        title: "Race condition",
        details: "Two writers can clobber state",
      },
      {
        id: "f4",
        severity: "nit",
        type: "style",
        file: "src/foo.ts",
        title: "Long line",
        details: "Could be split for readability",
      },
    ],
    overallVerdict: "changes_requested",
    ...overrides,
  };
}

function buildAgent(reviewOverride?: Review) {
  let capturedRuntime: unknown;
  let capturedOpts: { prompt: string; systemPrompt: string; workingDirectory: string; timeoutMs: number; runId: string } | undefined;
  let capturedStageName: unknown;
  let capturedSchema: unknown;

  const agentRunner = {
    run: vi.fn().mockImplementation(
      async (
        runtime: unknown,
        opts: { prompt: string; systemPrompt: string; workingDirectory: string; timeoutMs: number; runId: string },
        stageName: unknown,
        schema: unknown,
      ) => {
        capturedRuntime = runtime;
        capturedOpts = opts;
        capturedStageName = stageName;
        capturedSchema = schema;
        return {
          raw: "raw reviewer transcript",
          parsed: {
            stage: "reviewer" as const,
            payload: reviewOverride ?? makeReview(),
          },
        };
      },
    ),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn(),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

  return {
    agent,
    agentRunner,
    artifactRepo,
    logger,
    getRuntime: () => capturedRuntime,
    getOpts: () => capturedOpts,
    getStageName: () => capturedStageName,
    getSchema: () => capturedSchema,
  };
}

describe("ReviewerAgent.run()", () => {
  it("logs the start of the reviewer agent with the runId", async () => {
    const { agent, logger } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff --git a/x b/x", makeTaskBundle(), "run-1");

    expect(logger.info).toHaveBeenCalledWith(
      { runId: "run-1" },
      "Starting reviewer agent (Codex CLI)",
    );
  });

  it("invokes the agent runner with the reviewer stage, codex runtime, and reviewer schema", async () => {
    const { agent, getRuntime, getOpts, getStageName, getSchema } = buildAgent();
    const bundle = makeTaskBundle();

    await agent.run(makePlan(), makeExecutionReport(), "diff content", bundle, "run-1");

    expect(getRuntime()).toBe("codex");
    expect(getStageName()).toBe("reviewer");
    expect(getSchema()).toBeDefined();

    const opts = getOpts();
    expect(opts?.workingDirectory).toBe(bundle.repo.repoPath);
    expect(opts?.runId).toBe("run-1");
    expect(typeof opts?.timeoutMs).toBe("number");
    expect(opts?.timeoutMs).toBeGreaterThan(0);
  });

  it("renders the plan, execution report, and diff into the user/system prompts", async () => {
    const { agent, getOpts } = buildAgent();
    const bundle = makeTaskBundle();
    const plan = makePlan();
    const report = makeExecutionReport({ summary: "Distinctive execution summary marker" });

    await agent.run(plan, report, "+++ added this diff line +++", bundle, "run-1");

    const opts = getOpts();
    expect(opts?.prompt).toContain("Distinctive execution summary marker");
    expect(opts?.prompt).toContain("added this diff line");
    expect(opts?.prompt).not.toContain("{{diff}}");
    expect(opts?.systemPrompt.length).toBeGreaterThan(0);
  });

  it("persists a ReviewerTranscript artifact with the raw CLI output", async () => {
    const { agent, artifactRepo } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        type: "ReviewerTranscript",
        version: 3,
        rawText: "raw reviewer transcript",
      }),
    );
  });

  it("persists a Review artifact (version 1) with the parsed payload as both JSON and raw text", async () => {
    const review = makeReview();
    const { agent, artifactRepo } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        type: "Review",
        version: 1,
        payloadJson: review,
        rawText: JSON.stringify(review, null, 2),
      }),
    );
  });

  it("counts blocker and important findings correctly and logs them on completion", async () => {
    const { agent, logger } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find((c: unknown[]) => c[1] === "Review completed");
    expect(completionLog).toBeDefined();
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.runId).toBe("run-1");
    expect(payload?.reviewId).toBe("rev-001");
    expect(payload?.verdict).toBe("changes_requested");
    expect(payload?.totalFindings).toBe(4);
    expect(payload?.blockerCount).toBe(1);
    expect(payload?.importantCount).toBe(2);
  });

  it("reports zero blockers/important findings when the review approves with no findings", async () => {
    const cleanReview = makeReview({ findings: [], overallVerdict: "approved" });
    const { agent, logger } = buildAgent(cleanReview);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find((c: unknown[]) => c[1] === "Review completed");
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.verdict).toBe("approved");
    expect(payload?.totalFindings).toBe(0);
    expect(payload?.blockerCount).toBe(0);
    expect(payload?.importantCount).toBe(0);
  });

  it("returns the parsed review payload to the caller", async () => {
    const review = makeReview();
    const { agent } = buildAgent(review);

    const result = await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(result).toEqual(review);
  });

  it("propagates an error from the agent runner (e.g. CLI parse failure or timeout) without persisting a Review artifact", async () => {
    const { agent, artifactRepo, agentRunner } = buildAgent();
    agentRunner.run.mockRejectedValueOnce(new Error("codex CLI timed out"));

    await expect(
      agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1"),
    ).rejects.toThrow("codex CLI timed out");

    expect(artifactRepo.create).not.toHaveBeenCalled();
  });
});
