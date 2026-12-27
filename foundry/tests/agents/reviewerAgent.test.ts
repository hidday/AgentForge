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
    requirementsTraceability: "Traceability",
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

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "nit",
    type: "style",
    file: "src/foo.ts",
    title: "Minor nit",
    details: "Could be cleaner.",
    ...overrides,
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

function buildAgent(reviewOverrides: Partial<Review> = {}) {
  let capturedSystemPrompt = "";
  let capturedUserPrompt = "";
  let capturedRuntime: unknown;

  const agentRunner = {
    run: vi.fn().mockImplementation(
      async (
        runtime: unknown,
        opts: { prompt: string; systemPrompt: string },
      ) => {
        capturedRuntime = runtime;
        capturedSystemPrompt = opts.systemPrompt;
        capturedUserPrompt = opts.prompt;
        return {
          raw: "raw reviewer transcript",
          parsed: {
            stage: "reviewer" as const,
            payload: makeReview(reviewOverrides),
          },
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
    getSystemPrompt: () => capturedSystemPrompt,
    getUserPrompt: () => capturedUserPrompt,
    getRuntime: () => capturedRuntime,
  };
}

describe("ReviewerAgent.run()", () => {
  it("renders prompts with plan, executionReport and diff substituted", async () => {
    const { agent, getUserPrompt } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "diff --git a/foo b/foo", makeTaskBundle(), "run-1");

    const userPrompt = getUserPrompt();
    expect(userPrompt).not.toContain("{{plan}}");
    expect(userPrompt).not.toContain("{{executionReport}}");
    expect(userPrompt).not.toContain("{{diff}}");
  });

  it("persists a ReviewerTranscript artifact (version 3) with the raw output", async () => {
    const { agent, artifactRepo } = buildAgent();

    await agent.run(makePlan(), makeExecutionReport(), "some diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]);
    const transcript = calls.find(
      (a: unknown) => (a as { type?: string }).type === "ReviewerTranscript",
    ) as { version: number; rawText: string; runId: string };

    expect(transcript).toBeDefined();
    expect(transcript.version).toBe(3);
    expect(transcript.rawText).toBe("raw reviewer transcript");
    expect(transcript.runId).toBe("run-1");
  });

  it("persists a Review artifact (version 1) with the parsed payload", async () => {
    const { agent, artifactRepo } = buildAgent({ reviewId: "rev-42" });

    await agent.run(makePlan(), makeExecutionReport(), "some diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]);
    const reviewArtifact = calls.find(
      (a: unknown) => (a as { type?: string }).type === "Review",
    ) as { version: number; payloadJson: { reviewId: string } };

    expect(reviewArtifact).toBeDefined();
    expect(reviewArtifact.version).toBe(1);
    expect(reviewArtifact.payloadJson.reviewId).toBe("rev-42");
  });

  it("returns the parsed review unchanged", async () => {
    const { agent } = buildAgent({ overallVerdict: "changes_requested" });

    const review = await agent.run(
      makePlan(),
      makeExecutionReport(),
      "some diff",
      makeTaskBundle(),
      "run-1",
    );

    expect(review.overallVerdict).toBe("changes_requested");
    expect(review.reviewId).toBe("rev-001");
  });

  it("counts blocker and important findings separately from other severities in the completion log", async () => {
    const { agent, logger } = buildAgent({
      findings: [
        makeFinding({ id: "f1", severity: "blocker" }),
        makeFinding({ id: "f2", severity: "blocker" }),
        makeFinding({ id: "f3", severity: "important" }),
        makeFinding({ id: "f4", severity: "suggestion" }),
        makeFinding({ id: "f5", severity: "nit" }),
      ],
    });

    await agent.run(makePlan(), makeExecutionReport(), "some diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    expect(completionLog).toBeDefined();
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.blockerCount).toBe(2);
    expect(payload?.importantCount).toBe(1);
    expect(payload?.totalFindings).toBe(5);
  });

  it("logs zero blocker/important counts when there are no findings", async () => {
    const { agent, logger } = buildAgent({ findings: [] });

    await agent.run(makePlan(), makeExecutionReport(), "some diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.blockerCount).toBe(0);
    expect(payload?.importantCount).toBe(0);
    expect(payload?.totalFindings).toBe(0);
  });

  it("invokes the agent runner with the reviewer runtime stage and workingDirectory from the task bundle", async () => {
    const { agent, getRuntime, agentRunner } = buildAgent();
    const bundle = makeTaskBundle();

    await agent.run(makePlan(), makeExecutionReport(), "some diff", bundle, "run-1");

    expect(getRuntime()).toBeDefined();
    const opts = agentRunner.run.mock.calls[0][1] as { workingDirectory: string; runId: string };
    expect(opts.workingDirectory).toBe(bundle.repo.repoPath);
    expect(opts.runId).toBe("run-1");
  });
});
