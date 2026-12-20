import { describe, it, expect, vi } from "vitest";
import { PlannerAgent } from "../../src/agents/plannerAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";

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
    constraints: { requiredChecks: [], maxFilesChanged: 10, maxDiffLines: 500, forbiddenPatterns: [], mustNotTouch: [] },
    definitionOfDone: [],
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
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
    ...overrides,
  };
}

function buildPlannerAgent(planOverrides: Partial<Plan> = {}) {
  let capturedPrompt = "";
  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return { raw: "raw text", parsed: { payload: makePlan(planOverrides) } };
    }),
  };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const agent = new PlannerAgent(agentRunner as never, artifactRepo as never, logger as never);
  return { agent, agentRunner, artifactRepo, logger, getPrompt: () => capturedPrompt };
}

describe("PlannerAgent.run() planReviewFindings section", () => {
  it("renders findings with severity/title/id/details when provided", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", {
      planReviewFindings: {
        summary: "Needs tightening",
        findings: [{ id: "f1", severity: "blocker", title: "Missing auth check", details: "add guard" }],
      },
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## AI Plan Review Findings (from previous plan)");
    expect(prompt).toContain("**Review Summary:** Needs tightening");
    expect(prompt).toContain("- **[blocker] Missing auth check** (f1): add guard");
  });

  it("omits the section when no planReviewFindings are given", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1");
    expect(getPrompt()).not.toContain("AI Plan Review Findings");
  });
});

describe("PlannerAgent.run() previousPlan section", () => {
  it("renders steps, risks, assumptions, and open questions when all are present", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const previousPlan = makePlan({
      planVersion: 3,
      summary: "Old plan",
      confidence: 0.5,
      risks: ["Rate limiting"],
      assumptions: ["API is stable"],
      openQuestions: [{ id: "q1", question: "Which provider?", requiredForExecution: true }],
      testPlan: "Integration tests",
    });

    await agent.run(makeTaskBundle(), "run-1", { previousPlan });

    const prompt = getPrompt();
    expect(prompt).toContain("## Previously Rejected Plan (v3)");
    expect(prompt).toContain("**Confidence:** 50%");
    expect(prompt).toContain("**Risks:**\n- Rate limiting");
    expect(prompt).toContain("**Assumptions:**\n- API is stable");
    expect(prompt).toContain("Which provider? *(blocks execution)*");
    expect(prompt).toContain("**Test Plan:** Integration tests");
  });

  it("omits risks/assumptions/questions sub-sections when they are empty", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const previousPlan = makePlan({ risks: [], assumptions: [], openQuestions: [] });

    await agent.run(makeTaskBundle(), "run-1", { previousPlan });

    const prompt = getPrompt();
    expect(prompt).toContain("Previously Rejected Plan");
    expect(prompt).not.toContain("**Risks:**");
    expect(prompt).not.toContain("**Assumptions:**");
    expect(prompt).not.toContain("**Open Questions:**");
  });

  it("omits the section entirely when there is no previousPlan", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1");
    expect(getPrompt()).not.toContain("Previously Rejected Plan");
  });
});

describe("PlannerAgent.run() priorSkills section", () => {
  it("renders a heading combining name and taskCategory when name is present", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", {
      priorSkills: [
        {
          id: "sk1",
          repoSlug: "test-repo",
          name: "deploy-service",
          description: "How to deploy safely",
          taskCategory: "deployment",
          skillMarkdown: "Run the deploy script.",
          utilityScore: 0.8,
          lastUsedAt: new Date(),
        },
      ],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## Prior Skills from Similar Tasks");
    expect(prompt).toContain("### deploy-service (deployment)");
    expect(prompt).toContain("How to deploy safely");
    expect(prompt).toContain("Run the deploy script.");
  });

  it("falls back to the taskCategory alone as the heading when name/description are absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", {
      priorSkills: [
        {
          id: "sk1",
          repoSlug: "test-repo",
          name: null,
          description: null,
          taskCategory: "deployment",
          skillMarkdown: "Run the deploy script.",
          utilityScore: 0.8,
          lastUsedAt: new Date(),
        },
      ],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("### deployment\n\nRun the deploy script.");
  });

  it("omits the section when priorSkills is empty or absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", { priorSkills: [] });
    expect(getPrompt()).not.toContain("Prior Skills");
  });
});

describe("PlannerAgent.run() artifact persistence and planVersionOverride", () => {
  it("persists a PlannerTranscript and a Plan artifact at the plan's own version", async () => {
    const { agent, artifactRepo } = buildPlannerAgent({ planVersion: 4 });

    const result = await agent.run(makeTaskBundle(), "run-1");

    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", type: "PlannerTranscript", version: 1, rawText: "raw text" }),
    );
    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", type: "Plan", version: 4 }),
    );
    expect(result.planVersion).toBe(4);
  });

  it("overrides the plan version when planVersionOverride is given, to avoid version collisions", async () => {
    const { agent, artifactRepo } = buildPlannerAgent({ planVersion: 1 });

    const result = await agent.run(makeTaskBundle(), "run-1", { planVersionOverride: 7 });

    expect(result.planVersion).toBe(7);
    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "Plan", version: 7 }),
    );
  });

  it("logs a summary including plan version, confidence, and step count", async () => {
    const { agent, logger } = buildPlannerAgent({ planVersion: 2, confidence: 0.77, steps: [{ id: "s1", title: "t", description: "d" }] });

    await agent.run(makeTaskBundle(), "run-1");

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", planVersion: 2, confidence: 0.77, steps: 1 }),
      "Plan created",
    );
  });
});
