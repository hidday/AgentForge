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
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
  };
}

function makeReport(): ExecutionReport {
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
    reviewId: "rev-1",
    summary: "Looks mostly fine.",
    findings: [
      {
        id: "f1",
        severity: "blocker",
        type: "bug",
        file: "src/foo.ts",
        title: "Missing null check",
        details: "This will throw on null input.",
      },
      {
        id: "f2",
        severity: "important",
        type: "style",
        file: "src/foo.ts",
        title: "Inconsistent naming",
        details: "Use camelCase.",
      },
      {
        id: "f3",
        severity: "nit",
        type: "style",
        file: "src/foo.ts",
        title: "Trailing whitespace",
        details: "Minor.",
      },
    ],
    overallVerdict: "changes_requested",
    ...overrides,
  };
}

function buildAgent(reviewOverrides: Partial<Review> = {}, runImpl?: () => Promise<unknown>) {
  let capturedSystemPrompt = "";
  let capturedUserPrompt = "";

  const agentRunner = {
    run:
      runImpl ??
      vi.fn().mockImplementation(
        async (_runtime: unknown, opts: { prompt: string; systemPrompt: string }) => {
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
  };
}

describe("ReviewerAgent.run()", () => {
  it("renders the reviewer system and user prompt templates with plan/executionReport/diff context", async () => {
    const { agent, getSystemPrompt, getUserPrompt } = buildAgent();

    await agent.run(makePlan(), makeReport(), "diff --git a/x b/x", makeTaskBundle(), "run-1");

    expect(getSystemPrompt().length).toBeGreaterThan(0);
    expect(getUserPrompt()).toContain("diff --git a/x b/x");
    expect(getUserPrompt()).not.toContain("{{diff}}");
  });

  it("persists a ReviewerTranscript artifact with the raw CLI output", async () => {
    const { agent, artifactRepo } = buildAgent();

    await agent.run(makePlan(), makeReport(), "some diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]) as Array<{
      type: string;
      rawText: string;
      runId: string;
      version: number;
    }>;
    const transcript = calls.find((a) => a.type === "ReviewerTranscript");

    expect(transcript).toBeDefined();
    expect(transcript?.rawText).toBe("raw reviewer transcript");
    expect(transcript?.runId).toBe("run-1");
    expect(transcript?.version).toBe(3);
  });

  it("persists a Review artifact with the parsed payload as version 1", async () => {
    const { agent, artifactRepo } = buildAgent({ overallVerdict: "approved" });

    await agent.run(makePlan(), makeReport(), "some diff", makeTaskBundle(), "run-1");

    const calls = artifactRepo.create.mock.calls.map((c: unknown[]) => c[0]) as Array<{
      type: string;
      version: number;
      payloadJson: { overallVerdict: string };
    }>;
    const reviewArtifact = calls.find((a) => a.type === "Review");

    expect(reviewArtifact).toBeDefined();
    expect(reviewArtifact?.version).toBe(1);
    expect(reviewArtifact?.payloadJson.overallVerdict).toBe("approved");
  });

  it("returns the parsed Review unchanged", async () => {
    const { agent } = buildAgent({ overallVerdict: "changes_requested" });

    const review = await agent.run(makePlan(), makeReport(), "diff", makeTaskBundle(), "run-1");

    expect(review.overallVerdict).toBe("changes_requested");
    expect(review.findings).toHaveLength(3);
    expect(review.reviewId).toBe("rev-1");
  });

  it("logs blocker and important finding counts separately from total findings", async () => {
    const { agent, logger } = buildAgent();

    await agent.run(makePlan(), makeReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    expect(completionLog).toBeDefined();
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.totalFindings).toBe(3);
    expect(payload?.blockerCount).toBe(1);
    expect(payload?.importantCount).toBe(1);
    expect(payload?.verdict).toBe("changes_requested");
  });

  it("counts zero blockers and zero important findings when there are none", async () => {
    const { agent, logger } = buildAgent({
      findings: [
        {
          id: "f1",
          severity: "nit",
          type: "style",
          file: "src/foo.ts",
          title: "Trailing whitespace",
          details: "Minor.",
        },
      ],
      overallVerdict: "approved",
    });

    await agent.run(makePlan(), makeReport(), "diff", makeTaskBundle(), "run-1");

    const completionLog = logger.info.mock.calls.find(
      (c: unknown[]) => c[1] === "Review completed",
    );
    const payload = completionLog?.[0] as Record<string, unknown> | undefined;
    expect(payload?.blockerCount).toBe(0);
    expect(payload?.importantCount).toBe(0);
    expect(payload?.totalFindings).toBe(1);
  });

  it("propagates an error from agentRunner.run without persisting any artifact", async () => {
    const failingRun = vi.fn().mockRejectedValue(new Error("Codex CLI crashed"));
    const { agent, artifactRepo } = buildAgent({}, failingRun);

    await expect(
      agent.run(makePlan(), makeReport(), "diff", makeTaskBundle(), "run-1"),
    ).rejects.toThrow("Codex CLI crashed");

    expect(artifactRepo.create).not.toHaveBeenCalled();
  });

  it("logs the start of the reviewer run with the runId before invoking the CLI", async () => {
    const { agent, logger } = buildAgent();

    await agent.run(makePlan(), makeReport(), "diff", makeTaskBundle(), "run-42");

    expect(logger.info).toHaveBeenCalledWith(
      { runId: "run-42" },
      "Starting reviewer agent (Codex CLI)",
    );
  });
});
