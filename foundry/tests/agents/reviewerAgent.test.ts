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
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-001",
    summary: "Looks good overall.",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildReviewerAgent(review: Review = makeReview()) {
  let capturedPrompt = "";
  let capturedSystemPrompt = "";

  const agentRunner = {
    run: vi.fn().mockImplementation(
      async (_runtime: unknown, opts: { prompt: string; systemPrompt: string }) => {
        capturedPrompt = opts.prompt;
        capturedSystemPrompt = opts.systemPrompt;
        return {
          raw: "raw reviewer transcript",
          parsed: { payload: review },
        };
      },
    ),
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

  return {
    agent,
    agentRunner,
    artifactRepo,
    logger,
    getPrompt: () => capturedPrompt,
    getSystemPrompt: () => capturedSystemPrompt,
  };
}

describe("ReviewerAgent.run()", () => {
  it("persists the ReviewerTranscript and Review artifacts", async () => {
    const { agent, artifactRepo } = buildReviewerAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff text", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]) as Record<
      string,
      unknown
    >[];
    const transcript = calls.find((a) => a.type === "ReviewerTranscript");
    const reviewArtifact = calls.find((a) => a.type === "Review");

    expect(transcript).toMatchObject({ runId: "run-1", version: 3, rawText: "raw reviewer transcript" });
    expect(reviewArtifact).toMatchObject({ runId: "run-1", version: 1 });
    expect((reviewArtifact?.payloadJson as Review).reviewId).toBe("rev-001");
  });

  it("returns the parsed review payload", async () => {
    const review = makeReview({ overallVerdict: "changes_requested" });
    const { agent } = buildReviewerAgent(review);

    const result = await agent.run(
      makePlan(),
      makeExecutionReport(),
      "diff text",
      makeTaskBundle(),
      "run-1",
    );

    expect(result).toEqual(review);
  });

  it("renders the diff and taskBundle into the user and system prompts", async () => {
    const { agent, getPrompt, getSystemPrompt } = buildReviewerAgent();

    await agent.run(
      makePlan(),
      makeExecutionReport(),
      "diff --git a/foo.ts b/foo.ts",
      makeTaskBundle(),
      "run-1",
    );

    expect(getPrompt()).toContain("diff --git a/foo.ts b/foo.ts");
    expect(getPrompt()).toContain("Test issue");
    expect(getSystemPrompt()).toContain("code reviewer");
  });

  it("logs blocker and important finding counts alongside the verdict", async () => {
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t1", details: "d1" },
        { id: "f2", severity: "blocker", type: "bug", file: "b.ts", title: "t2", details: "d2" },
        {
          id: "f3",
          severity: "important",
          type: "missing-test",
          file: "c.ts",
          title: "t3",
          details: "d3",
        },
        { id: "f4", severity: "nit", type: "style", file: "d.ts", title: "t4", details: "d4" },
      ],
    });
    const { agent, logger } = buildReviewerAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    expect(completionLog).toBeDefined();
    const payload = completionLog?.[0] as Record<string, unknown>;
    expect(payload.blockerCount).toBe(2);
    expect(payload.importantCount).toBe(1);
    expect(payload.totalFindings).toBe(4);
    expect(payload.verdict).toBe("changes_requested");
  });

  it("propagates a rejection from the agent runner without persisting any artifact", async () => {
    const agentRunner = { run: vi.fn().mockRejectedValue(new Error("malformed CLI output")) };
    const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

    await expect(
      agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1"),
    ).rejects.toThrow("malformed CLI output");

    expect(artifactRepo.create).not.toHaveBeenCalled();
  });
});
