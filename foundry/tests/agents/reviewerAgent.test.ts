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
    summary: "done",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "",
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Looks fine overall.",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildAgent(review: Review) {
  let capturedSystemPrompt = "";
  let capturedUserPrompt = "";

  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, opts: { prompt: string; systemPrompt?: string }) => {
      capturedSystemPrompt = opts.systemPrompt ?? "";
      capturedUserPrompt = opts.prompt;
      return {
        raw: "raw reviewer transcript",
        parsed: { stage: "reviewer" as const, success: true, payload: review },
        success: true,
        stage: "reviewer" as const,
        durationMs: 1,
      };
    }),
  };

  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

  return {
    agent,
    agentRunner,
    artifactRepo,
    logger,
    getSystemPrompt: () => capturedSystemPrompt,
    getUserPrompt: () => capturedUserPrompt,
  };
}

describe("ReviewerAgent.run()", () => {
  it("routes to the reviewer runtime/stage and renders the plan, execution report, and diff into the prompts", async () => {
    const { agent, agentRunner, getUserPrompt } = buildAgent(makeReview());

    await agent.run(makePlan(), makeExecutionReport(), "diff --git a/a.ts b/a.ts", makeTaskBundle(), "run-1");

    expect(agentRunner.run).toHaveBeenCalledWith(
      "codex",
      expect.objectContaining({ workingDirectory: "/tmp", runId: "run-1" }),
      "reviewer",
      expect.anything(),
    );
    expect(getUserPrompt()).toContain("diff --git a/a.ts b/a.ts");
  });

  it("persists both the raw transcript artifact and the structured Review artifact", async () => {
    const review = makeReview({ reviewId: "rev-42" });
    const { agent, artifactRepo } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", type: "ReviewerTranscript", rawText: "raw reviewer transcript" }),
    );
    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        type: "Review",
        rawText: JSON.stringify(review, null, 2),
      }),
    );
  });

  it("returns the parsed review to the caller", async () => {
    const review = makeReview({ reviewId: "rev-99" });
    const { agent } = buildAgent(review);

    const result = await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(result).toEqual(review);
  });

  it("counts blocker and important findings for the completion log without miscounting other severities", async () => {
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
        { id: "f2", severity: "blocker", type: "bug", file: "b.ts", title: "t", details: "d" },
        { id: "f3", severity: "important", type: "bug", file: "c.ts", title: "t", details: "d" },
        { id: "f4", severity: "nit", type: "style", file: "d.ts", title: "t", details: "d" },
      ],
    });
    const { agent, logger } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        reviewId: review.reviewId,
        verdict: "changes_requested",
        totalFindings: 4,
        blockerCount: 2,
        importantCount: 1,
      }),
      "Review completed",
    );
  });

  it("logs the start of the reviewer agent before invoking the runner", async () => {
    const { agent, logger } = buildAgent(makeReview());

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-7");

    expect(logger.info).toHaveBeenCalledWith({ runId: "run-7" }, "Starting reviewer agent (Codex CLI)");
  });
});
