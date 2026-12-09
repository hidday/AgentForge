import { describe, it, expect, vi } from "vitest";
import { ExecutorAgent } from "../../src/agents/executorAgent.js";
import { PlanReviewerAgent } from "../../src/agents/planReviewerAgent.js";
import { PlanReviserAgent } from "../../src/agents/planReviserAgent.js";
import { AnswerResearcherAgent } from "../../src/agents/answerResearcherAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";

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
    requirementsTraceability: "Traceability",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
    testPlan: "Run tests",
    confidence: 0.9,
  };
}

function makePlanReview(): PlanReview {
  return { reviewId: "plan-rev-001", summary: "ok", findings: [], overallVerdict: "approved" };
}

describe("ExecutorAgent.run() - operator note section", () => {
  it("renders the operator-note block in the prompt when options.operatorNote is set", async () => {
    let capturedPrompt = "";
    const agentRunner = {
      run: vi.fn().mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
        capturedPrompt = opts.prompt;
        return {
          raw: "raw",
          parsed: {
            stage: "executor" as const,
            payload: {
              executionVersion: 1,
              summary: "done",
              filesChanged: [],
              checks: {
                lint: { status: "pass", details: "" },
                typecheck: { status: "pass", details: "" },
                tests: { status: "pass", details: "" },
              },
              notes: [],
              prDraftCreated: true,
              score: 0.9,
              scoreRationale: "ok",
            },
          },
        };
      }),
    };
    const artifactRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn(), findLatestByType: vi.fn() };
    const githubClient = { createDraftPR: vi.fn().mockResolvedValue(101), getPRDiff: vi.fn(), getDefaultBranch: vi.fn() };
    const gitService = { commitAndPush: vi.fn().mockResolvedValue(undefined) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

    const agent = new ExecutorAgent(
      agentRunner as never,
      artifactRepo as never,
      githubClient as never,
      gitService as never,
      logger as never,
    );

    await agent.run(makePlan(), makeTaskBundle(), "run-1", undefined, {
      operatorNote: "Please double-check the rate limit handling.",
    });

    expect(capturedPrompt).toContain("## Operator Note");
    expect(capturedPrompt).toContain("Please double-check the rate limit handling.");
    expect(capturedPrompt).toContain("flag the conflict in your execution report");
  });
});

describe("PlanReviewerAgent.run() - operator note section", () => {
  it("renders the operator-note block in the prompt when options.operatorNote is set", async () => {
    let capturedPrompt = "";
    const agentRunner = {
      run: vi.fn().mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
        capturedPrompt = opts.prompt;
        return {
          raw: "raw",
          parsed: { payload: { reviewId: "r1", summary: "ok", findings: [], overallVerdict: "approved" } },
        };
      }),
    };
    const artifactRepo = { create: vi.fn().mockResolvedValue({}) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

    const agent = new PlanReviewerAgent(agentRunner as never, artifactRepo as never, logger as never);

    await agent.run(makePlan(), makeTaskBundle(), "run-1", {
      operatorNote: "Looks fine, just confirming.",
    });

    expect(capturedPrompt).toContain("## Operator Note");
    expect(capturedPrompt).toContain("Looks fine, just confirming.");
    expect(capturedPrompt).toContain("prefer `changes_requested`");
  });
});

describe("PlanReviserAgent.run() - operator note section", () => {
  it("renders the operator-note block in the prompt when options.operatorNote is set", async () => {
    let capturedPrompt = "";
    const agentRunner = {
      run: vi.fn().mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
        capturedPrompt = opts.prompt;
        return {
          raw: "raw",
          parsed: {
            payload: {
              revision: {
                originalPlanVersion: 1,
                revisedPlanVersion: 2,
                reviewId: "r1",
                dispositions: [],
              },
              revisedPlan: { ...makePlan(), planVersion: 2 },
            },
          },
        };
      }),
    };
    const artifactRepo = { create: vi.fn().mockResolvedValue({}) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

    const agent = new PlanReviserAgent(agentRunner as never, artifactRepo as never, logger as never);

    await agent.run(makePlan(), makePlanReview(), makeTaskBundle(), "run-1", {
      operatorNote: "Keep the migration step first.",
    });

    expect(capturedPrompt).toContain("## Operator Note");
    expect(capturedPrompt).toContain("Keep the migration step first.");
    expect(capturedPrompt).toContain("do not drop the findings in favor of the note");
  });
});

describe("AnswerResearcherAgent.run() - no open questions", () => {
  it("omits the 'Open Questions to Research' section when the plan has no openQuestions", async () => {
    let capturedPrompt = "";
    const agentRunner = {
      run: vi.fn().mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
        capturedPrompt = opts.prompt;
        return {
          raw: "raw",
          parsed: {
            payload: { summary: "nothing to research", answers: [], completedAt: "2026-01-01T00:00:00Z" },
          },
        };
      }),
    };
    const artifactRepo = { create: vi.fn().mockResolvedValue({}) };
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

    const agent = new AnswerResearcherAgent(agentRunner as never, artifactRepo as never, logger as never);

    await agent.run({ ...makePlan(), openQuestions: [] }, makeTaskBundle(), "run-1");

    expect(capturedPrompt).not.toContain("## Open Questions to Research");
  });
});
