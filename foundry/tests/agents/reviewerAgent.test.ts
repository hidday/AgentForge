import { describe, it, expect, vi } from "vitest";
import { ReviewerAgent } from "../../src/agents/reviewerAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";

function makeTaskBundle(): TaskBundle {
  return {
    issue: { id: "LIN-1", title: "Test issue", description: "Test description", labels: [], priority: 0 },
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
    requirementsTraceability: "",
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
    summary: "Implemented",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "good",
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Looks fine",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildReviewerAgent(review: Review) {
  let capturedInput: { prompt: string; systemPrompt?: string } | undefined;
  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, input: { prompt: string; systemPrompt?: string }) => {
      capturedInput = input;
      return { raw: "raw output", parsed: { payload: review } };
    }),
  };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

  return { agent, agentRunner, artifactRepo, logger, getInput: () => capturedInput };
}

describe("ReviewerAgent.run", () => {
  it("runs the reviewer on the codex runtime with a rendered prompt and returns the review", async () => {
    const review = makeReview();
    const { agent, agentRunner, getInput } = buildReviewerAgent(review);

    const result = await agent.run(makePlan(), makeExecutionReport(), "diff content", makeTaskBundle(), "run-1");

    expect(agentRunner.run).toHaveBeenCalledWith(
      "codex",
      expect.objectContaining({ workingDirectory: "/tmp", runId: "run-1" }),
      "reviewer",
      expect.anything(),
    );
    expect(getInput()?.prompt.length).toBeGreaterThan(0);
    expect(getInput()?.systemPrompt?.length).toBeGreaterThan(0);
    expect(result).toEqual(review);
  });

  it("persists a ReviewerTranscript artifact with the raw output", async () => {
    const review = makeReview();
    const { agent, artifactRepo } = buildReviewerAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff content", makeTaskBundle(), "run-1");

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", type: "ReviewerTranscript", rawText: "raw output" }),
    );
  });

  it("persists a Review artifact with the parsed review payload", async () => {
    const review = makeReview({ overallVerdict: "changes_requested" });
    const { agent, artifactRepo } = buildReviewerAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff content", makeTaskBundle(), "run-1");

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", type: "Review", payloadJson: review }),
    );
  });

  it("logs a summary including blocker and important finding counts", async () => {
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t1", details: "d1" },
        { id: "f2", severity: "important", type: "bug", file: "b.ts", title: "t2", details: "d2" },
        { id: "f3", severity: "nit", type: "style", file: "c.ts", title: "t3", details: "d3" },
      ],
    });
    const { agent, logger } = buildReviewerAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff content", makeTaskBundle(), "run-1");

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        verdict: "changes_requested",
        totalFindings: 3,
        blockerCount: 1,
        importantCount: 1,
      }),
      "Review completed",
    );
  });
});
