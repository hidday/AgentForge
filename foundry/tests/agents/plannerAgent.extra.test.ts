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

function makePlanOutput(planVersion = 2) {
  return {
    raw: "raw text",
    parsed: {
      payload: {
        planVersion,
        summary: "Test plan",
        assumptions: [],
        openQuestions: [],
        risks: [],
        steps: [{ id: "s1", title: "Step 1", description: "Do something" }],
        testPlan: "Run tests",
        confidence: 0.9,
      },
    },
  };
}

function buildPlannerAgent(output = makePlanOutput()) {
  let capturedPrompt = "";
  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return output;
    }),
  };
  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn(),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const agent = new PlannerAgent(agentRunner as never, artifactRepo as never, logger as never);
  return { agent, agentRunner, artifactRepo, logger, getPrompt: () => capturedPrompt };
}

function makePreviousPlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "Original plan",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Do the thing" }],
    testPlan: "Run tests",
    confidence: 0.75,
    ...overrides,
  };
}

describe("PlannerAgent.run() - previousPlanSection", () => {
  it("renders the previously rejected plan with steps, confidence, and test plan", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", { previousPlan: makePreviousPlan() });

    const prompt = getPrompt();
    expect(prompt).toContain("## Previously Rejected Plan (v1)");
    expect(prompt).toContain("**Summary:** Original plan");
    expect(prompt).toContain("**Confidence:** 75%");
    expect(prompt).toContain("1. **Step 1** (s1): Do the thing");
    expect(prompt).toContain("**Test Plan:** Run tests");
  });

  it("includes risks, assumptions, and open questions sections when present", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", {
      previousPlan: makePreviousPlan({
        risks: ["Migration could fail"],
        assumptions: ["DB is Postgres"],
        openQuestions: [
          { id: "q1", question: "Which auth method?", requiredForExecution: true },
          { id: "q2", question: "Which logging library?", requiredForExecution: false },
        ],
      }),
    });

    const prompt = getPrompt();
    expect(prompt).toContain("**Risks:**\n- Migration could fail");
    expect(prompt).toContain("**Assumptions:**\n- DB is Postgres");
    expect(prompt).toContain("**Open Questions:**");
    expect(prompt).toContain("[q1] Which auth method? *(blocks execution)*");
    expect(prompt).toContain("[q2] Which logging library?\n");
  });

  it("omits risks/assumptions/open-questions sub-sections when all are empty", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", { previousPlan: makePreviousPlan() });

    const prompt = getPrompt();
    expect(prompt).not.toContain("**Risks:**");
    expect(prompt).not.toContain("**Assumptions:**");
    expect(prompt).not.toContain("**Open Questions:**");
  });

  it("omits the previousPlanSection entirely when no previousPlan is given", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1");
    expect(getPrompt()).not.toContain("Previously Rejected Plan");
  });
});

describe("PlannerAgent.run() - planReviewSection", () => {
  it("renders the plan review summary and each finding", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", {
      planReviewFindings: {
        summary: "Missing rollback plan",
        findings: [
          { id: "f1", severity: "blocker", title: "No rollback", details: "Add a rollback step" },
        ],
      },
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## AI Plan Review Findings (from previous plan)");
    expect(prompt).toContain("**Review Summary:** Missing rollback plan");
    expect(prompt).toContain("- **[blocker] No rollback** (f1): Add a rollback step");
  });

  it("omits the planReviewSection when not provided", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1");
    expect(getPrompt()).not.toContain("AI Plan Review Findings");
  });
});

describe("PlannerAgent.run() - priorSkillsSection", () => {
  it("renders a skill heading with name and taskCategory when name is present", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", {
      priorSkills: [
        {
          id: "sk1",
          name: "auth-middleware",
          taskCategory: "auth",
          description: "Use JWT for stateless auth.",
          skillMarkdown: "Always validate the signature.",
        } as never,
      ],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## Prior Skills from Similar Tasks");
    expect(prompt).toContain("### auth-middleware (auth)");
    expect(prompt).toContain("Use JWT for stateless auth.");
    expect(prompt).toContain("Always validate the signature.");
  });

  it("falls back to taskCategory alone as the heading when name is absent, and omits the intro when description is absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", {
      priorSkills: [
        {
          id: "sk2",
          name: null,
          taskCategory: "database optimization",
          description: null,
          skillMarkdown: "Always cache connections.",
        } as never,
      ],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("### database optimization\n\nAlways cache connections.");
  });

  it("omits the priorSkillsSection when the list is empty or absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    await agent.run(makeTaskBundle(), "run-1", { priorSkills: [] });
    expect(getPrompt()).not.toContain("Prior Skills from Similar Tasks");
  });
});

describe("PlannerAgent.run() - planVersionOverride", () => {
  it("overrides the parsed plan's planVersion on the returned plan and the stored Plan artifact", async () => {
    const { agent, artifactRepo } = buildPlannerAgent(makePlanOutput(2));

    const plan = await agent.run(makeTaskBundle(), "run-1", { planVersionOverride: 7 });

    expect(plan.planVersion).toBe(7);
    const planArtifactCall = artifactRepo.create.mock.calls.find(
      (call: unknown[]) => (call[0] as { type: string }).type === "Plan",
    );
    expect((planArtifactCall![0] as { version: number }).version).toBe(7);
    expect((planArtifactCall![0] as { payloadJson: { planVersion: number } }).payloadJson.planVersion).toBe(7);
  });

  it("keeps the parsed plan's own planVersion when no override is given", async () => {
    const { agent } = buildPlannerAgent(makePlanOutput(4));
    const plan = await agent.run(makeTaskBundle(), "run-1");
    expect(plan.planVersion).toBe(4);
  });
});
