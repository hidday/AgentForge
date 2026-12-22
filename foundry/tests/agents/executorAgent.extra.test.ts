import { describe, it, expect, vi } from "vitest";
import { ExecutorAgent } from "../../src/agents/executorAgent.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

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

function buildAgent() {
  let capturedUserPrompt = "";
  let capturedLogPayload: Record<string, unknown> | undefined;

  const agentRunner = {
    run: vi.fn().mockImplementation(
      async (_runtime: unknown, opts: { prompt: string; systemPrompt: string }) => {
        capturedUserPrompt = opts.prompt;
        return {
          raw: "raw executor transcript",
          parsed: { stage: "executor" as const, payload: makeReport() },
        };
      },
    ),
  };

  const artifactRepo = {
    create: vi.fn().mockResolvedValue({ id: "artifact-new" }),
    findByRunId: vi.fn(),
    findLatestByType: vi.fn(),
  };

  const githubClient = {
    createDraftPR: vi.fn().mockResolvedValue(101),
    getPRDiff: vi.fn(),
    getDefaultBranch: vi.fn(),
  };

  const gitService = { commitAndPush: vi.fn().mockResolvedValue(undefined) };

  const logger = {
    info: vi.fn().mockImplementation((payload: Record<string, unknown>) => {
      if (capturedLogPayload === undefined) capturedLogPayload = payload;
    }),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };

  const agent = new ExecutorAgent(
    agentRunner as never,
    artifactRepo as never,
    githubClient as never,
    gitService as never,
    logger as never,
  );

  return {
    agent,
    getUserPrompt: () => capturedUserPrompt,
    getStartLogPayload: () => capturedLogPayload,
  };
}

describe("ExecutorAgent.run() - operatorNote branch", () => {
  it("injects the operator-note section into the user prompt when options.operatorNote is set", async () => {
    const { agent, getUserPrompt } = buildAgent();

    await agent.run(makePlan(), makeTaskBundle(), "run-1", undefined, {
      operatorNote: "Please also update the changelog.",
    });

    const prompt = getUserPrompt();
    expect(prompt).toContain("## Operator Note");
    expect(prompt).toContain("Please also update the changelog.");
    expect(prompt).not.toContain("{{operatorNoteSection}}");
  });

  it("logs hasOperatorNote=true when an operator note is present", async () => {
    const { agent, getStartLogPayload } = buildAgent();

    await agent.run(makePlan(), makeTaskBundle(), "run-1", undefined, {
      operatorNote: "note",
    });

    expect(getStartLogPayload()?.hasOperatorNote).toBe(true);
  });

  it("omits the operator-note heading and logs hasOperatorNote=false when no note is given", async () => {
    const { agent, getUserPrompt, getStartLogPayload } = buildAgent();

    await agent.run(makePlan(), makeTaskBundle(), "run-1");

    expect(getUserPrompt()).not.toContain("## Operator Note");
    expect(getStartLogPayload()?.hasOperatorNote).toBe(false);
  });
});
