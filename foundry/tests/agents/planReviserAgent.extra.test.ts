import { describe, it, expect, vi } from "vitest";
import { PlanReviserAgent } from "../../src/agents/planReviserAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { PlanReview } from "../../src/schemas/planReview.js";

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

function makePlanReview(): PlanReview {
  return {
    reviewId: "plan-rev-001",
    summary: "Looks fine",
    findings: [],
    overallVerdict: "approved",
  };
}

function buildPlanReviserAgent() {
  let capturedPrompt = "";
  let capturedStartLog: Record<string, unknown> | undefined;

  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return {
        raw: "raw text",
        parsed: {
          payload: {
            revision: {
              originalPlanVersion: 1,
              revisedPlanVersion: 2,
              reviewId: "plan-rev-001",
              dispositions: [],
            },
            revisedPlan: { ...makePlan(), planVersion: 2 },
          },
        },
      };
    }),
  };

  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };

  const logger = {
    info: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
      if (capturedStartLog === undefined) capturedStartLog = payload;
    }),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const agent = new PlanReviserAgent(agentRunner as never, artifactRepo as never, logger as never);

  return { agent, getPrompt: () => capturedPrompt, getStartLog: () => capturedStartLog };
}

describe("PlanReviserAgent.run() - operatorNote branch", () => {
  it("injects the operator-note section when options.operatorNote is set", async () => {
    const { agent, getPrompt } = buildPlanReviserAgent();

    await agent.run(makePlan(), makePlanReview(), makeTaskBundle(), "run-1", {
      operatorNote: "Keep backwards compatibility with v1 clients.",
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## Operator Note");
    expect(prompt).toContain("Keep backwards compatibility with v1 clients.");
    expect(prompt).not.toContain("{{operatorNoteSection}}");
  });

  it("logs hasOperatorNote=true when a note is present, false otherwise", async () => {
    const withNote = buildPlanReviserAgent();
    await withNote.agent.run(makePlan(), makePlanReview(), makeTaskBundle(), "run-1", {
      operatorNote: "x",
    });
    expect(withNote.getStartLog()?.hasOperatorNote).toBe(true);

    const withoutNote = buildPlanReviserAgent();
    await withoutNote.agent.run(makePlan(), makePlanReview(), makeTaskBundle(), "run-1");
    expect(withoutNote.getStartLog()?.hasOperatorNote).toBe(false);
  });
});
