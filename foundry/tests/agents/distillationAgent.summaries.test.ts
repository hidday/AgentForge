import { describe, it, expect, vi, beforeEach } from "vitest";
import { DistillationAgent } from "../../src/agents/distillationAgent.js";
import type { Run } from "../../src/domain/types.js";
import { RunState } from "../../src/domain/runState.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueTitle: "Add auth middleware",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Done,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function buildDeps() {
  const agentRunner = { run: vi.fn() };
  const artifactRepo = { findLatestByType: vi.fn(), findByRunId: vi.fn(), create: vi.fn() };
  const agentSkillRepo = {
    findActiveByRepo: vi.fn().mockResolvedValue([]),
    countActiveByRepo: vi.fn().mockResolvedValue(0),
    create: vi.fn(),
    displaceAndCreate: vi.fn(),
    findById: vi.fn(),
    findLowestUtilityActive: vi.fn(),
    archiveById: vi.fn(),
    findTopKByRelevance: vi.fn().mockResolvedValue([]),
    incrementSuccess: vi.fn(),
    incrementFailure: vi.fn(),
    archiveIfLowUtility: vi.fn(),
  };
  const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn() };
  const config = { MAX_SKILLS_PER_REPO: 5, NOVELTY_SIMILARITY_THRESHOLD: 0.5 };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };

  return { agentRunner, artifactRepo, agentSkillRepo, eventRepo, config, logger };
}

function buildAgent(deps: ReturnType<typeof buildDeps>): DistillationAgent {
  return new DistillationAgent(
    deps.agentRunner as never,
    deps.artifactRepo as never,
    deps.agentSkillRepo as never,
    deps.eventRepo as never,
    deps.config,
    deps.logger as never,
  );
}

const PASSING_EXECUTION_REPORT = {
  executionVersion: 1,
  summary: "x".repeat(2000),
  filesChanged: Array.from({ length: 45 }, (_, i) => `src/file${i}.ts`),
  checks: {
    lint: { status: "pass", details: "irrelevant pass detail" },
    typecheck: { status: "fail", details: "type error on line 10" },
    tests: { status: "pass", details: "irrelevant pass detail" },
  },
  notes: Array.from({ length: 20 }, (_, i) => `note ${i}`),
  prDraftCreated: true,
  score: 0.77,
  scoreRationale: "Good coverage overall.",
};

const PASSING_PLAN = {
  planVersion: 1,
  summary: "y".repeat(1000),
  requirementsTraceability: "",
  assumptions: Array.from({ length: 10 }, (_, i) => `assumption ${i}`),
  openQuestions: [],
  risks: Array.from({ length: 10 }, (_, i) => `risk ${i}`),
  steps: Array.from({ length: 15 }, (_, i) => ({
    id: `s${i}`,
    title: `Step ${i}`,
    description: `Description for step ${i}`,
  })),
  testPlan: "z".repeat(600),
  confidence: 0.91,
};

const PASSING_REMEDIATION = {
  reviewId: "rev-1",
  readyForHumanReview: true,
  resolution: Array.from({ length: 20 }, (_, i) => ({
    findingId: `f${i}`,
    status: "accepted" as const,
    action: `action ${i}`,
    rationale: `rationale ${i}`,
  })),
  executionReport: PASSING_EXECUTION_REPORT,
};

describe("DistillationAgent prompt summaries - schema-valid artifacts", () => {
  beforeEach(() => vi.clearAllMocks());

  it("builds field-aware summaries for Plan, ExecutionReport, and Remediation artifacts, including cap/truncation behavior", async () => {
    const deps = buildDeps();
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve({ id: "a1", runId: "run-1", type, version: 1, payloadJson: PASSING_PLAN, rawText: "", createdAt: new Date() });
      }
      if (type === "ExecutionReport") {
        return Promise.resolve({ id: "a2", runId: "run-1", type, version: 1, payloadJson: PASSING_EXECUTION_REPORT, rawText: "", createdAt: new Date() });
      }
      if (type === "Remediation") {
        return Promise.resolve({ id: "a3", runId: "run-1", type, version: 1, payloadJson: PASSING_REMEDIATION, rawText: "", createdAt: new Date() });
      }
      return Promise.resolve(null);
    });

    let capturedPrompt = "";
    deps.agentRunner.run.mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return { raw: "raw", parsed: { payload: { shouldPersist: false, reason: "trivial" } } };
    });

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    // Plan summary: truncated long summary/testPlan, step cap with "…and N more steps"
    expect(capturedPrompt).toContain("**Confidence**: 0.91");
    expect(capturedPrompt).toContain("…and 3 more steps");
    expect(capturedPrompt).toContain("…and 2 more"); // assumptions/risks cap at 8 of 10

    // Execution summary: non-pass check includes details, pass check omits them
    expect(capturedPrompt).toContain("- typecheck: fail — type error on line 10");
    expect(capturedPrompt).toContain("- lint: pass");
    expect(capturedPrompt).not.toContain("- lint: pass — irrelevant pass detail");
    expect(capturedPrompt).toContain("…and 5 more"); // filesChanged cap at 40 of 45
    expect(capturedPrompt).toContain("…and 5 more"); // notes cap at 15 of 20

    // Remediation summary
    expect(capturedPrompt).toContain("## Remediation Summary");
    expect(capturedPrompt).toContain("**Ready for human review**: true");
    expect(capturedPrompt).toContain("…and 5 more"); // resolution cap at 15 of 20
  });

  it("falls back to truncated JSON when an artifact's payload fails schema validation", async () => {
    const deps = buildDeps();
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") {
        return Promise.resolve({ id: "a1", runId: "run-1", type, version: 1, payloadJson: { notAPlan: true }, rawText: "", createdAt: new Date() });
      }
      if (type === "ExecutionReport") {
        return Promise.resolve({ id: "a2", runId: "run-1", type, version: 1, payloadJson: { notAReport: true }, rawText: "", createdAt: new Date() });
      }
      if (type === "Remediation") {
        return Promise.resolve({ id: "a3", runId: "run-1", type, version: 1, payloadJson: { notRemediation: true }, rawText: "", createdAt: new Date() });
      }
      return Promise.resolve(null);
    });

    let capturedPrompt = "";
    deps.agentRunner.run.mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return { raw: "raw", parsed: { payload: { shouldPersist: false, reason: "trivial" } } };
    });

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    expect(capturedPrompt).toContain('"notAPlan":true');
    expect(capturedPrompt).toContain('"notAReport":true');
    expect(capturedPrompt).toContain('## Remediation Summary\n{"notRemediation":true}');
  });

  it("renders '_none_' placeholders for empty steps/risks/assumptions/filesChanged/notes/resolution", async () => {
    const deps = buildDeps();
    const emptyPlan = { ...PASSING_PLAN, assumptions: [], risks: [], steps: [] };
    const emptyReport = { ...PASSING_EXECUTION_REPORT, filesChanged: [], notes: [] };
    const emptyRemediation = { ...PASSING_REMEDIATION, resolution: [] };
    deps.artifactRepo.findLatestByType.mockImplementation((_runId: string, type: string) => {
      if (type === "Plan") return Promise.resolve({ id: "a1", runId: "run-1", type, version: 1, payloadJson: emptyPlan, rawText: "", createdAt: new Date() });
      if (type === "ExecutionReport") return Promise.resolve({ id: "a2", runId: "run-1", type, version: 1, payloadJson: emptyReport, rawText: "", createdAt: new Date() });
      if (type === "Remediation") return Promise.resolve({ id: "a3", runId: "run-1", type, version: 1, payloadJson: emptyRemediation, rawText: "", createdAt: new Date() });
      return Promise.resolve(null);
    });

    let capturedPrompt = "";
    deps.agentRunner.run.mockImplementation(async (_r: unknown, opts: { prompt: string }) => {
      capturedPrompt = opts.prompt;
      return { raw: "raw", parsed: { payload: { shouldPersist: false, reason: "trivial" } } };
    });

    const agent = buildAgent(deps);
    await agent.run("run-1", makeRun());

    const noneCount = (capturedPrompt.match(/_none_/g) ?? []).length;
    expect(noneCount).toBeGreaterThanOrEqual(5);
  });
});
