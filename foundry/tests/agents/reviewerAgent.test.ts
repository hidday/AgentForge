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
    summary: "Implemented the feature",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
  } as unknown as ExecutionReport;
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-001",
    summary: "Looks good overall",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildReviewerAgent(review: Review) {
  const agentRunner = {
    run: vi.fn().mockResolvedValue({
      raw: "raw transcript text",
      parsed: { payload: review },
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
  it("persists the raw transcript and structured review as separate artifacts, and returns the parsed review", async () => {
    const review = makeReview();
    const { agent, artifactRepo } = buildReviewerAgent(review);

    const result = await agent.run(
      makePlan(),
      makeExecutionReport(),
      "diff --git a/foo.ts b/foo.ts",
      makeTaskBundle(),
      "run-1",
    );

    expect(result).toEqual(review);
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
        rawText: JSON.stringify(review, null, 2),
      }),
    );
  });

  it("calls the agent runner with the reviewer stage, schema, and the repo's working directory", async () => {
    const review = makeReview();
    const { agent, agentRunner } = buildReviewerAgent(review);
    const bundle = makeTaskBundle();

    await agent.run(makePlan(), makeExecutionReport(), "diff text", bundle, "run-42");

    expect(agentRunner.run).toHaveBeenCalledTimes(1);
    const [runtime, input, label, schema] = agentRunner.run.mock.calls[0];
    expect(label).toBe("reviewer");
    expect(schema).toBeDefined();
    expect(input).toMatchObject({
      workingDirectory: bundle.repo.repoPath,
      runId: "run-42",
    });
    expect(typeof input.prompt).toBe("string");
    expect(typeof input.systemPrompt).toBe("string");
    expect(typeof runtime).toBe("string");
  });

  it("logs blocker and important finding counts computed from the review's findings", async () => {
    const review = makeReview({
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "Bug", details: "d" },
        {
          id: "f2",
          severity: "important",
          type: "bug",
          file: "b.ts",
          title: "Bug2",
          details: "d2",
        },
        { id: "f3", severity: "important", type: "nit", file: "c.ts", title: "Nit", details: "d3" },
        { id: "f4", severity: "nit", type: "nit", file: "d.ts", title: "Nit2", details: "d4" },
      ],
      overallVerdict: "changes_requested",
    });
    const { agent, logger } = buildReviewerAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-7");

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-7",
        reviewId: "rev-001",
        verdict: "changes_requested",
        totalFindings: 4,
        blockerCount: 1,
        importantCount: 2,
      }),
      "Review completed",
    );
  });

  it("propagates an error from the agent runner without creating any artifacts", async () => {
    const agentRunner = { run: vi.fn().mockRejectedValue(new Error("CLI crashed")) };
    const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

    await expect(
      agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-err"),
    ).rejects.toThrow("CLI crashed");

    expect(artifactRepo.create).not.toHaveBeenCalled();
  });
});
