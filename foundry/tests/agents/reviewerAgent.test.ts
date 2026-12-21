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

function makePlan(): Plan {
  return {
    planVersion: 1,
    summary: "Test plan",
    requirementsTraceability: "Traceability",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
  };
}

function makeExecutionReport(): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the change",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks solid",
  };
}

function buildReviewerAgent(review: Review) {
  const agentRunner = {
    run: vi.fn().mockResolvedValue({
      raw: "raw transcript text",
      parsed: {
        payload: review,
      },
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
  };

  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

  return { agent, agentRunner, artifactRepo, logger };
}

describe("ReviewerAgent.run()", () => {
  it("returns the parsed review and persists both transcript and review artifacts", async () => {
    const review: Review = {
      reviewId: "rev-001",
      summary: "Mostly fine, a couple of nits",
      findings: [
        {
          id: "f1",
          severity: "nit",
          type: "style",
          file: "src/foo.ts",
          title: "Minor style issue",
          details: "Consider renaming this variable.",
        },
      ],
      overallVerdict: "approved",
    };
    const { agent, agentRunner, artifactRepo } = buildReviewerAgent(review);

    const result = await agent.run(
      makePlan(),
      makeExecutionReport(),
      "diff --git a/src/foo.ts b/src/foo.ts",
      makeTaskBundle(),
      "run-1",
    );

    expect(result).toEqual(review);

    expect(agentRunner.run).toHaveBeenCalledTimes(1);
    const [runtime, opts, stage, schema] = agentRunner.run.mock.calls[0];
    expect(runtime).toBeDefined();
    expect(opts.workingDirectory).toBe("/tmp");
    expect(opts.runId).toBe("run-1");
    expect(stage).toBe("reviewer");
    expect(schema).toBeDefined();

    expect(artifactRepo.create).toHaveBeenCalledTimes(2);
    expect(artifactRepo.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        runId: "run-1",
        type: "ReviewerTranscript",
        version: 3,
        rawText: "raw transcript text",
      }),
    );
    expect(artifactRepo.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        runId: "run-1",
        type: "Review",
        version: 1,
        payloadJson: review,
      }),
    );
  });

  it("logs blocker and important finding counts separately from other severities", async () => {
    const review: Review = {
      reviewId: "rev-002",
      summary: "Needs changes",
      findings: [
        {
          id: "f1",
          severity: "blocker",
          type: "bug",
          file: "src/foo.ts",
          title: "Breaks the build",
          details: "This will not compile.",
        },
        {
          id: "f2",
          severity: "blocker",
          type: "bug",
          file: "src/bar.ts",
          title: "Null deref",
          details: "Possible crash.",
        },
        {
          id: "f3",
          severity: "important",
          type: "correctness",
          file: "src/baz.ts",
          title: "Off by one",
          details: "Loop bound is wrong.",
        },
        {
          id: "f4",
          severity: "nit",
          type: "style",
          file: "src/foo.ts",
          title: "Naming",
          details: "Rename this.",
        },
      ],
      overallVerdict: "changes_requested",
    };
    const { agent, logger } = buildReviewerAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff text", makeTaskBundle(), "run-2");

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-2",
        reviewId: "rev-002",
        verdict: "changes_requested",
        totalFindings: 4,
        blockerCount: 2,
        importantCount: 1,
      }),
      "Review completed",
    );
  });

  it("handles a review with zero findings without crashing on the filter/count logic", async () => {
    const review: Review = {
      reviewId: "rev-003",
      summary: "Nothing to flag",
      findings: [],
      overallVerdict: "approved",
    };
    const { agent, logger } = buildReviewerAgent(review);

    const result = await agent.run(
      makePlan(),
      makeExecutionReport(),
      "",
      makeTaskBundle(),
      "run-3",
    );

    expect(result.findings).toHaveLength(0);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ totalFindings: 0, blockerCount: 0, importantCount: 0 }),
      "Review completed",
    );
  });
});
