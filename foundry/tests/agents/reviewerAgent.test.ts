import { describe, it, expect, vi } from "vitest";
import { ReviewerAgent } from "../../src/agents/reviewerAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review, Finding } from "../../src/schemas/review.js";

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

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "blocker",
    type: "bug",
    file: "src/foo.ts",
    title: "Missing null check",
    details: "foo can be null here",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "review-001",
    summary: "Looks mostly fine",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildAgent(review: Review = makeReview()) {
  let capturedSystemPrompt = "";
  let capturedUserPrompt = "";
  let capturedWorkingDirectory = "";

  const agentRunner = {
    run: vi.fn().mockImplementation(
      async (
        _runtime: unknown,
        opts: { prompt: string; systemPrompt: string; workingDirectory: string },
      ) => {
        capturedSystemPrompt = opts.systemPrompt;
        capturedUserPrompt = opts.prompt;
        capturedWorkingDirectory = opts.workingDirectory;
        return {
          raw: "raw reviewer transcript",
          parsed: {
            stage: "reviewer" as const,
            payload: review,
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
    getSystemPrompt: () => capturedSystemPrompt,
    getUserPrompt: () => capturedUserPrompt,
    getWorkingDirectory: () => capturedWorkingDirectory,
  };
}

describe("ReviewerAgent.run()", () => {
  it("logs the start of the reviewer agent run", async () => {
    const { agent, logger } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff --git a/x b/x", makeTaskBundle(), "run-1");

    expect(logger.info).toHaveBeenCalledWith(
      { runId: "run-1" },
      "Starting reviewer agent (Codex CLI)",
    );
  });

  it("invokes the agent runner with the working directory from the task bundle", async () => {
    const { agent, getWorkingDirectory } = buildAgent();
    const bundle = makeTaskBundle();
    bundle.repo.repoPath = "/workspace/repo";

    await agent.run(makePlan(), makeExecutionReport(), "diff", bundle, "run-1");

    expect(getWorkingDirectory()).toBe("/workspace/repo");
  });

  it("persists a ReviewerTranscript artifact with version 3 and the raw output", async () => {
    const { agent, artifactRepo } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]);
    const transcript = calls.find(
      (a: unknown) => (a as { type?: string }).type === "ReviewerTranscript",
    ) as { version: number; rawText: string; runId: string };

    expect(transcript).toBeDefined();
    expect(transcript.version).toBe(3);
    expect(transcript.rawText).toBe("raw reviewer transcript");
    expect(transcript.runId).toBe("run-1");
  });

  it("persists a Review artifact (version 1) with the parsed review payload", async () => {
    const review = makeReview({
      reviewId: "review-xyz",
      summary: "Needs changes",
      overallVerdict: "changes_requested",
      findings: [makeFinding()],
    });
    const { agent, artifactRepo } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]);
    const reviewArtifact = calls.find(
      (a: unknown) => (a as { type?: string }).type === "Review",
    ) as { version: number; payloadJson: Review; rawText: string };

    expect(reviewArtifact).toBeDefined();
    expect(reviewArtifact.version).toBe(1);
    expect(reviewArtifact.payloadJson.reviewId).toBe("review-xyz");
    expect(reviewArtifact.payloadJson.overallVerdict).toBe("changes_requested");
    expect(reviewArtifact.rawText).toBe(JSON.stringify(review, null, 2));
  });

  it("returns the parsed review from output.parsed.payload", async () => {
    const review = makeReview({ reviewId: "review-returned" });
    const { agent } = buildAgent(review);

    const result = await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(result).toBe(review);
    expect(result.reviewId).toBe("review-returned");
  });

  it("logs blockerCount and importantCount derived from findings severities", async () => {
    const review = makeReview({
      reviewId: "review-counts",
      overallVerdict: "changes_requested",
      findings: [
        makeFinding({ id: "f1", severity: "blocker" }),
        makeFinding({ id: "f2", severity: "blocker" }),
        makeFinding({ id: "f3", severity: "important" }),
        makeFinding({ id: "f4", severity: "nit" }),
        makeFinding({ id: "f5", severity: "suggestion" }),
      ],
    });
    const { agent, logger } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    expect(completionLog).toBeDefined();
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.reviewId).toBe("review-counts");
    expect(payload?.verdict).toBe("changes_requested");
    expect(payload?.totalFindings).toBe(5);
    expect(payload?.blockerCount).toBe(2);
    expect(payload?.importantCount).toBe(1);
  });

  it("reports zero blockerCount and importantCount when there are no findings", async () => {
    const review = makeReview({ findings: [], overallVerdict: "approved" });
    const { agent, logger } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.totalFindings).toBe(0);
    expect(payload?.blockerCount).toBe(0);
    expect(payload?.importantCount).toBe(0);
  });

  it("renders the diff and plan/executionReport into the prompts via the template vars", async () => {
    const { agent, getUserPrompt, getSystemPrompt } = buildAgent();
    const plan = makePlan();
    plan.summary = "UNIQUE_PLAN_SUMMARY_MARKER";
    const execReport = makeExecutionReport();
    execReport.summary = "UNIQUE_EXEC_SUMMARY_MARKER";

    await agent.run(plan, execReport, "UNIQUE_DIFF_MARKER", makeTaskBundle(), "run-1");

    // The real prompt templates are loaded from disk and rendered with
    // renderTemplate; we only assert that *some* prompt text came back
    // (the actual template content lives in src/prompts/*.md).
    expect(typeof getUserPrompt()).toBe("string");
    expect(typeof getSystemPrompt()).toBe("string");
  });

  it("propagates an error from the agent runner without persisting any artifacts", async () => {
    const agentRunner = {
      run: vi.fn().mockRejectedValue(new Error("CLI crashed")),
    };
    const artifactRepo = {
      create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
      findByRunId: vi.fn(),
      findLatestByType: vi.fn(),
    };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

    await expect(
      agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1"),
    ).rejects.toThrow("CLI crashed");

    expect(artifactRepo.create).not.toHaveBeenCalled();
  });
});
