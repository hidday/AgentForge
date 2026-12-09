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
    severity: "nit",
    type: "style",
    file: "src/foo.ts",
    title: "Minor nit",
    details: "Consider renaming this variable.",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "Looks reasonable overall.",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildAgent(review: Review) {
  const agentRunner = {
    run: vi.fn().mockResolvedValue({
      raw: "raw reviewer transcript",
      parsed: {
        stage: "reviewer" as const,
        payload: review,
      },
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn(),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const agent = new ReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

  return { agent, agentRunner, artifactRepo, logger };
}

describe("ReviewerAgent.run()", () => {
  it("persists a ReviewerTranscript artifact with the raw CLI output", async () => {
    const { agent, artifactRepo } = buildAgent(makeReview());

    await agent.run(makePlan(), makeExecutionReport(), "diff --git a/x b/x", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0] as { type: string; rawText: string });
    const transcript = calls.find((c) => c.type === "ReviewerTranscript");
    expect(transcript).toBeDefined();
    expect(transcript!.rawText).toBe("raw reviewer transcript");
  });

  it("persists a Review artifact containing the parsed review payload", async () => {
    const review = makeReview({ overallVerdict: "changes_requested" });
    const { agent, artifactRepo } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map(
      (c: unknown[]) => c[0] as { type: string; payloadJson: Review },
    );
    const reviewArtifact = calls.find((c) => c.type === "Review");
    expect(reviewArtifact).toBeDefined();
    expect(reviewArtifact!.payloadJson.overallVerdict).toBe("changes_requested");
    expect(reviewArtifact!.payloadJson.reviewId).toBe(review.reviewId);
  });

  it("returns the parsed review to the caller", async () => {
    const review = makeReview({ summary: "distinctive summary" });
    const { agent } = buildAgent(review);

    const result = await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    expect(result.summary).toBe("distinctive summary");
  });

  it("counts blocker and important findings separately in the completion log, excluding suggestions and nits", async () => {
    const review = makeReview({
      findings: [
        makeFinding({ id: "f1", severity: "blocker" }),
        makeFinding({ id: "f2", severity: "blocker" }),
        makeFinding({ id: "f3", severity: "important" }),
        makeFinding({ id: "f4", severity: "suggestion" }),
        makeFinding({ id: "f5", severity: "nit" }),
      ],
    });
    const { agent, logger } = buildAgent(review);

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find((c: unknown[]) => c[1] === "Review completed");
    expect(completionLog).toBeDefined();
    const payload = completionLog?.[0] as Record<string, unknown>;
    expect(payload.blockerCount).toBe(2);
    expect(payload.importantCount).toBe(1);
    expect(payload.totalFindings).toBe(5);
    expect(payload.verdict).toBe("approved");
  });

  it("reports zero blockers and importants when there are no findings", async () => {
    const { agent, logger } = buildAgent(makeReview({ findings: [] }));

    await agent.run(makePlan(), makeExecutionReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find((c: unknown[]) => c[1] === "Review completed");
    const payload = completionLog?.[0] as Record<string, unknown>;
    expect(payload.blockerCount).toBe(0);
    expect(payload.importantCount).toBe(0);
    expect(payload.totalFindings).toBe(0);
  });

  it("passes the agent runner the reviewer stage, working directory, and runId", async () => {
    const { agent, agentRunner } = buildAgent(makeReview());
    const taskBundle = makeTaskBundle();

    await agent.run(makePlan(), makeExecutionReport(), "diff", taskBundle, "run-42");

    const [runtimeArg, inputArg, stageArg] = agentRunner.run.mock.calls[0]!;
    expect(runtimeArg).toBe("codex");
    expect(stageArg).toBe("reviewer");
    expect((inputArg as { workingDirectory: string }).workingDirectory).toBe(taskBundle.repo.repoPath);
    expect((inputArg as { runId: string }).runId).toBe("run-42");
  });

  it("renders the diff and plan summary into the rendered prompts", async () => {
    const { agent, agentRunner } = buildAgent(makeReview());
    const plan = makePlan();

    await agent.run(plan, makeExecutionReport(), "+added line\n-removed line", makeTaskBundle(), "run-1");

    const inputArg = agentRunner.run.mock.calls[0]![1] as { prompt: string; systemPrompt?: string };
    expect(inputArg.prompt).toContain("+added line");
  });
});
