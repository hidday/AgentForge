import { describe, it, expect, vi } from "vitest";
import { PlannerAgent } from "../../src/agents/plannerAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";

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

function buildPlannerAgent() {
  let capturedPrompt = "";

  const agentRunner = {
    run: vi.fn().mockImplementation(async (_runtime: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return makePlanOutput();
    }),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn(),
  };

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  const agent = new PlannerAgent(agentRunner as never, artifactRepo as never, logger as never);

  return { agent, getPrompt: () => capturedPrompt };
}

describe("PlannerAgent.run() - previousPlanSection", () => {
  const previousPlan: Plan = {
    planVersion: 3,
    summary: "Add OAuth support",
    requirementsTraceability: "",
    assumptions: ["Users already have Google accounts"],
    openQuestions: [{ id: "q1", question: "Which scopes?", requiredForExecution: true }],
    risks: ["Token refresh could fail silently"],
    steps: [{ id: "s1", title: "Add OAuth client", description: "Wire up the OAuth client" }],
    testPlan: "Add integration tests for the OAuth flow",
    confidence: 0.75,
  };

  it("renders the previously-rejected plan section with steps, risks, assumptions and questions", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", { previousPlan });

    const prompt = getPrompt();
    expect(prompt).toContain("## Previously Rejected Plan (v3)");
    expect(prompt).toContain("**Summary:** Add OAuth support");
    expect(prompt).toContain("**Confidence:** 75%");
    expect(prompt).toContain("1. **Add OAuth client** (s1): Wire up the OAuth client");
    expect(prompt).toContain("**Risks:**\n- Token refresh could fail silently");
    expect(prompt).toContain("**Assumptions:**\n- Users already have Google accounts");
    expect(prompt).toContain("**Open Questions:**\n- [q1] Which scopes? *(blocks execution)*");
    expect(prompt).toContain("**Test Plan:** Add integration tests for the OAuth flow");
    expect(prompt).toContain("Use this as the starting point for the new plan");
  });

  it("omits risks/assumptions/questions sub-sections when those arrays are empty", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", {
      previousPlan: { ...previousPlan, risks: [], assumptions: [], openQuestions: [] },
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## Previously Rejected Plan (v3)");
    expect(prompt).not.toContain("**Risks:**");
    expect(prompt).not.toContain("**Assumptions:**");
    expect(prompt).not.toContain("**Open Questions:**");
  });

  it("marks a non-blocking open question without the blocks-execution suffix", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", {
      previousPlan: {
        ...previousPlan,
        openQuestions: [{ id: "q2", question: "Nice to have?", requiredForExecution: false }],
      },
    });

    const prompt = getPrompt();
    expect(prompt).toContain("- [q2] Nice to have?");
    expect(prompt).not.toContain("Nice to have? *(blocks execution)*");
  });

  it("does not render the previously-rejected plan section when previousPlan is absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1");

    const prompt = getPrompt();
    expect(prompt).not.toContain("Previously Rejected Plan");
  });
});

describe("PlannerAgent.run() - planReviewSection", () => {
  it("renders the AI plan review findings section when planReviewFindings is provided", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", {
      planReviewFindings: {
        summary: "Plan missed error handling.",
        findings: [
          { id: "f1", severity: "important", title: "No retry logic", details: "API calls can fail silently." },
        ],
      },
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## AI Plan Review Findings (from previous plan)");
    expect(prompt).toContain("**Review Summary:** Plan missed error handling.");
    expect(prompt).toContain("- **[important] No retry logic** (f1): API calls can fail silently.");
    expect(prompt).toContain("Incorporate these findings into the revised plan where appropriate.");
  });

  it("omits the AI plan review findings section when planReviewFindings is absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1");

    const prompt = getPrompt();
    expect(prompt).not.toContain("AI Plan Review Findings");
  });
});

describe("PlannerAgent.run() - priorSkillsSection", () => {
  it("renders prior skills with name/taskCategory heading and description intro", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", {
      priorSkills: [
        {
          name: "oauth-setup",
          taskCategory: "auth",
          description: "How we wire up OAuth in this repo",
          skillMarkdown: "Use the shared OAuthClient helper.",
        },
      ],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("## Prior Skills from Similar Tasks");
    expect(prompt).toContain("### oauth-setup (auth)");
    expect(prompt).toContain("How we wire up OAuth in this repo");
    expect(prompt).toContain("Use the shared OAuthClient helper.");
  });

  it("falls back to taskCategory as the heading when name is absent", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", {
      priorSkills: [
        {
          name: null,
          taskCategory: "deployment",
          description: null,
          skillMarkdown: "Deploy via the staging pipeline.",
        },
      ],
    });

    const prompt = getPrompt();
    expect(prompt).toContain("### deployment\n\nDeploy via the staging pipeline.");
  });

  it("joins multiple skill blocks and omits the section when priorSkills is empty", async () => {
    const { agent, getPrompt } = buildPlannerAgent();
    const bundle = makeTaskBundle();

    await agent.run(bundle, "run-1", {
      priorSkills: [
        { name: "a", taskCategory: "x", description: null, skillMarkdown: "A content" },
        { name: "b", taskCategory: "y", description: null, skillMarkdown: "B content" },
      ],
    });
    const prompt = getPrompt();
    expect(prompt).toContain("### a (x)");
    expect(prompt).toContain("### b (y)");

    const { agent: agent2, getPrompt: getPrompt2 } = buildPlannerAgent();
    await agent2.run(bundle, "run-1", { priorSkills: [] });
    expect(getPrompt2()).not.toContain("Prior Skills from Similar Tasks");
  });
});
