import { describe, it, expect, vi } from "vitest";
import { PlannerAgent } from "../../src/agents/plannerAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { SkillDocument } from "../../src/domain/types.js";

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

function makePreviousPlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "Original summary",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step 1", description: "Original step" }],
    testPlan: "Original test plan",
    confidence: 0.75,
    ...overrides,
  };
}

function buildPlannerAgent() {
  let capturedPrompt = "";
  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return makePlanOutput();
    }),
  };
  const artifactRepo = { create: vi.fn().mockResolvedValue({ id: "artifact-new" }) };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const agent = new PlannerAgent(agentRunner as never, artifactRepo as never, logger as never);
  return { agent, agentRunner, artifactRepo, getPrompt: () => capturedPrompt };
}

describe("PlannerAgent.run() planReviewSection", () => {
  it("renders the review summary and each finding", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", {
      planReviewFindings: {
        summary: "Plan mostly fine, one gap",
        findings: [
          { id: "pf1", severity: "important", title: "Missing error handling", details: "Add try/catch" },
        ],
      },
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## AI Plan Review Findings (from previous plan)");
    expect(prompt).toContain("Plan mostly fine, one gap");
    expect(prompt).toContain("[important] Missing error handling");
    expect(prompt).toContain("Add try/catch");
  });

  it("omits the plan-review section when no planReviewFindings are given", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1");

    expect(getPrompt()).not.toContain("AI Plan Review Findings");
  });
});

describe("PlannerAgent.run() previousPlanSection", () => {
  it("renders the rejected plan's steps, risks, assumptions, and open questions", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const previousPlan = makePreviousPlan({
      risks: ["Risk A"],
      assumptions: ["Assumption A"],
      openQuestions: [{ id: "q1", question: "Still unclear?", requiredForExecution: true }],
    });

    await agent.run(makeTaskBundle(), "run-1", { previousPlan });

    const prompt = getPrompt();
    expect(prompt).toContain("## Previously Rejected Plan (v1)");
    expect(prompt).toContain("Original step");
    expect(prompt).toContain("**Risks:**");
    expect(prompt).toContain("Risk A");
    expect(prompt).toContain("**Assumptions:**");
    expect(prompt).toContain("Assumption A");
    expect(prompt).toContain("**Open Questions:**");
    expect(prompt).toContain("Still unclear?");
    expect(prompt).toContain("*(blocks execution)*");
    expect(prompt).toContain("**Confidence:** 75%");
  });

  it("omits risks/assumptions/questions blocks when those lists are empty", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const previousPlan = makePreviousPlan();

    await agent.run(makeTaskBundle(), "run-1", { previousPlan });

    const prompt = getPrompt();
    expect(prompt).toContain("## Previously Rejected Plan (v1)");
    expect(prompt).not.toContain("**Risks:**");
    expect(prompt).not.toContain("**Assumptions:**");
    expect(prompt).not.toContain("**Open Questions:**");
  });

  it("omits the previous-plan section entirely when no previousPlan is given", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1");

    expect(getPrompt()).not.toContain("Previously Rejected Plan");
  });
});

describe("PlannerAgent.run() priorSkillsSection", () => {
  function makeSkill(overrides: Partial<SkillDocument> = {}): SkillDocument {
    return {
      id: "skill-1",
      repoSlug: "acme/repo",
      name: "Use feature flags",
      description: "Gate risky changes behind a flag",
      taskCategory: "backend",
      skillMarkdown: "Always add a flag for risky rollouts.",
      utilityScore: 0.8,
      lastUsedAt: new Date(),
      ...overrides,
    };
  }

  it("renders a heading with name and category, plus the description and markdown", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", { priorSkills: [makeSkill()] });

    const prompt = getPrompt();
    expect(prompt).toContain("## Prior Skills from Similar Tasks");
    expect(prompt).toContain("### Use feature flags (backend)");
    expect(prompt).toContain("Gate risky changes behind a flag");
    expect(prompt).toContain("Always add a flag for risky rollouts.");
  });

  it("falls back to the task category alone as the heading when name is absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", {
      priorSkills: [makeSkill({ name: null, description: null })],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("### backend");
  });

  it("joins multiple skills with a blank line between them", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", {
      priorSkills: [makeSkill({ id: "s1", name: "Skill A" }), makeSkill({ id: "s2", name: "Skill B" })],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("### Skill A (backend)");
    expect(prompt).toContain("### Skill B (backend)");
  });

  it("omits the prior-skills section when priorSkills is empty or absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();

    await agent.run(makeTaskBundle(), "run-1", { priorSkills: [] });
    expect(getPrompt()).not.toContain("Prior Skills from Similar Tasks");

    await agent.run(makeTaskBundle(), "run-1");
    expect(getPrompt()).not.toContain("Prior Skills from Similar Tasks");
  });
});

describe("PlannerAgent.run() planVersionOverride", () => {
  it("overrides the parsed plan's version and persists the Plan artifact at that version", async () => {
    const { agent, artifactRepo } = buildPlannerAgent();

    const plan = await agent.run(makeTaskBundle(), "run-1", { planVersionOverride: 7 });

    expect(plan.planVersion).toBe(7);
    expect(artifactRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: "Plan", version: 7 }),
    );
  });

  it("uses the agent-returned plan version when no override is given", async () => {
    const { agent } = buildPlannerAgent();

    const plan = await agent.run(makeTaskBundle(), "run-1");

    expect(plan.planVersion).toBe(2);
  });
});
