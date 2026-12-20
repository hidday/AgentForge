import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run, SkillDocument } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { PlanReview } from "../../src/schemas/planReview.js";
import type { Review } from "../../src/schemas/review.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "test-repo",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

/** Minimal deps sufficient to construct the service; individual tests stub what they call. */
function buildMinimalDeps(overrides: Record<string, unknown> = {}) {
  return {
    runRepo: {},
    artifactRepo: {},
    eventRepo: { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn().mockResolvedValue([]) },
    linearClient: {},
    githubClient: {},
    gitService: {},
    repoRegistry: {},
    linearSync: {},
    githubSync: {},
    plannerAgent: {},
    planReviewerAgent: {},
    planReviserAgent: {},
    executorAgent: {},
    reviewerAgent: {},
    remediationAgent: {},
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    ...overrides,
  };
}

interface PrivateAccess {
  formatPlanComment(plan: Plan, statusNote?: string): string;
  formatExecutionReportComment(report: ExecutionReport): string;
  formatPlanReviewComment(planReview: PlanReview): string;
  formatPlanRevisionComment(
    dispositions: { findingId: string; status: string; rationale: string }[],
  ): string;
  formatCodeReviewComment(review: Review): string;
  formatRemediationComment(remediation: {
    resolution: { findingId: string; status: string; action: string; rationale: string }[];
    executionReport: { executionVersion: number; score: number; scoreRationale: string };
  }): string;
  retrieveSkillsForPlanning(run: Run): Promise<SkillDocument[]>;
  updateSkillMetrics(runId: string, success: boolean): Promise<void>;
}

function asPrivate(svc: OrchestratorService): PrivateAccess {
  return svc as unknown as PrivateAccess;
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 2,
    summary: "Add the login flow",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Implement form", description: "Build the login form" }],
    testPlan: "Unit tests",
    confidence: 0.82,
    ...overrides,
  };
}

describe("OrchestratorService.formatPlanComment", () => {
  it("renders steps, confidence percentage, and the approve/reject footer", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const text = asPrivate(svc).formatPlanComment(makePlan());

    expect(text).toContain("## AI Plan (v2) -- Confidence: 82%");
    expect(text).toContain("1. **Implement form**: Build the login form");
    expect(text).toContain("/approve-plan");
    expect(text).toContain("/reject-plan");
  });

  it("includes a status note when provided", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const text = asPrivate(svc).formatPlanComment(makePlan(), "Revised after feedback");

    expect(text).toContain("*Revised after feedback*");
  });

  it("lists open questions, flagging required-for-execution ones", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const plan = makePlan({
      openQuestions: [
        { id: "q1", question: "Which auth provider?", requiredForExecution: true },
        { id: "q2", question: "Dark mode too?", requiredForExecution: false },
      ],
    });
    const text = asPrivate(svc).formatPlanComment(plan);

    expect(text).toContain("Which auth provider? *blocks execution*");
    expect(text).toContain("Dark mode too?");
    expect(text).not.toContain("Dark mode too? *blocks execution*");
  });

  it("lists risks when present and omits the section when empty", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const withRisks = asPrivate(svc).formatPlanComment(makePlan({ risks: ["Rate limits"] }));
    const withoutRisks = asPrivate(svc).formatPlanComment(makePlan({ risks: [] }));

    expect(withRisks).toContain("**Risks:**");
    expect(withRisks).toContain("Rate limits");
    expect(withoutRisks).not.toContain("**Risks:**");
  });
});

describe("OrchestratorService.formatExecutionReportComment", () => {
  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 1,
      summary: "Implemented",
      filesChanged: [],
      checks: {
        lint: { status: "pass", details: "" },
        typecheck: { status: "fail", details: "type error" },
        tests: { status: "skip", details: "" },
      },
      notes: [],
      prDraftCreated: true,
      score: 0.6,
      scoreRationale: "partial",
      ...overrides,
    };
  }

  it("renders pass/fail/skip icons and the score percentage", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const text = asPrivate(svc).formatExecutionReportComment(makeReport());

    expect(text).toContain("Score: 60%");
    expect(text).toContain(":white_check_mark: **Lint**");
    expect(text).toContain(":x: **Typecheck**");
    expect(text).toContain(":heavy_minus_sign: **Tests**");
  });

  it("collapses many changed files into a <details> block", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const files = Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`);
    const text = asPrivate(svc).formatExecutionReportComment(makeReport({ filesChanged: files }));

    expect(text).toContain("<details>");
    expect(text).toContain("Files changed (9)");
  });

  it("includes notes only when present", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const withNotes = asPrivate(svc).formatExecutionReportComment(makeReport({ notes: ["Heads up"] }));
    const withoutNotes = asPrivate(svc).formatExecutionReportComment(makeReport({ notes: [] }));

    expect(withNotes).toContain("### Notes");
    expect(withNotes).toContain("Heads up");
    expect(withoutNotes).not.toContain("### Notes");
  });
});

describe("OrchestratorService.formatPlanReviewComment", () => {
  it("renders Approved vs Changes Requested headers and findings with step references", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const approved: PlanReview = {
      reviewId: "pr-1",
      overallVerdict: "approved",
      summary: "Looks solid",
      findings: [],
    };
    const changesRequested: PlanReview = {
      reviewId: "pr-2",
      overallVerdict: "changes_requested",
      summary: "Needs work",
      findings: [
        {
          id: "f1",
          severity: "blocker",
          type: "missing-validation",
          title: "Missing validation",
          affectedStepId: "s1",
          details: "Add checks",
        },
      ],
    };

    expect(asPrivate(svc).formatPlanReviewComment(approved)).toContain("Approved");
    const text = asPrivate(svc).formatPlanReviewComment(changesRequested);
    expect(text).toContain("Changes Requested");
    expect(text).toContain("**[BLOCKER]** Missing validation (step s1)");
  });
});

describe("OrchestratorService.formatPlanRevisionComment", () => {
  it("renders each disposition's finding id, status, and rationale", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const text = asPrivate(svc).formatPlanRevisionComment([
      { findingId: "f1", status: "accepted", rationale: "Good catch" },
    ]);

    expect(text).toContain("### Plan Revision Dispositions");
    expect(text).toContain("**f1** [accepted]: Good catch");
  });
});

describe("OrchestratorService.formatCodeReviewComment", () => {
  it("renders findings with file and optional line hint", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const review: Review = {
      reviewId: "rev-1",
      summary: "Needs a fix",
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "src/a.ts", lineHint: 10, title: "Null check", details: "add guard" },
      ],
    };

    const text = asPrivate(svc).formatCodeReviewComment(review);

    expect(text).toContain("Changes Requested");
    expect(text).toContain("**[IMPORTANT]** Null check (src/a.ts:10)");
  });

  it("omits the line number when lineHint is absent", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const review: Review = {
      reviewId: "rev-1",
      summary: "ok",
      overallVerdict: "approved",
      findings: [{ id: "f1", severity: "nit", type: "style", file: "src/a.ts", title: "Style", details: "nit" }],
    };

    const text = asPrivate(svc).formatCodeReviewComment(review);

    expect(text).toContain("(src/a.ts)");
    expect(text).not.toContain("src/a.ts:");
  });
});

describe("OrchestratorService.formatRemediationComment", () => {
  it("renders the score line and each resolution's action/rationale", () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    const text = asPrivate(svc).formatRemediationComment({
      resolution: [{ findingId: "f1", status: "accepted", action: "Fixed it", rationale: "Added guard" }],
      executionReport: { executionVersion: 2, score: 0.83, scoreRationale: "solid" },
    });

    expect(text).toContain("Implementation score (v2): 0.83 (83%)");
    expect(text).toContain("**f1** [accepted]: Fixed it");
    expect(text).toContain("*Rationale*: Added guard");
  });
});

describe("OrchestratorService.retrieveSkillsForPlanning", () => {
  it("returns an empty array when no agentSkillRepo is configured", async () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    expect(await asPrivate(svc).retrieveSkillsForPlanning(makeRun())).toEqual([]);
  });

  it("queries skills by repo and title/description, and records a SKILL_INJECTION event when any are found", async () => {
    const eventRepo = { create: vi.fn().mockResolvedValue({}), findByRunId: vi.fn() };
    const skill: SkillDocument = {
      id: "skill-1",
      repoSlug: "test-repo",
      name: "deploy",
      description: "deploy",
      taskCategory: "deployment",
      skillMarkdown: "# Deploy",
      utilityScore: 0.5,
      lastUsedAt: new Date(),
    };
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue([skill]) };
    const svc = new OrchestratorService(
      buildMinimalDeps({ eventRepo, agentSkillRepo }) as never,
    );

    const result = await asPrivate(svc).retrieveSkillsForPlanning(
      makeRun({ linearIssueTitle: "Add login", linearIssueDescription: "Use OAuth2" }),
    );

    expect(result).toEqual([skill]);
    expect(agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "test-repo",
      "Add login Use OAuth2",
      expect.any(Number),
    );
    expect(eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        payloadJson: { skillIds: ["skill-1"] },
      }),
    );
  });

  it("does not record an event when no skills are found", async () => {
    const eventRepo = { create: vi.fn(), findByRunId: vi.fn() };
    const agentSkillRepo = { findTopKByRelevance: vi.fn().mockResolvedValue([]) };
    const svc = new OrchestratorService(buildMinimalDeps({ eventRepo, agentSkillRepo }) as never);

    await asPrivate(svc).retrieveSkillsForPlanning(makeRun());

    expect(eventRepo.create).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.updateSkillMetrics", () => {
  it("does nothing when no agentSkillRepo is configured", async () => {
    const svc = new OrchestratorService(buildMinimalDeps() as never);
    await expect(asPrivate(svc).updateSkillMetrics("run-1", true)).resolves.toBeUndefined();
  });

  it("does nothing when there are no SKILL_INJECTION events", async () => {
    const eventRepo = { create: vi.fn(), findByRunId: vi.fn().mockResolvedValue([]) };
    const agentSkillRepo = { incrementSuccess: vi.fn(), incrementFailure: vi.fn(), archiveIfLowUtility: vi.fn() };
    const svc = new OrchestratorService(buildMinimalDeps({ eventRepo, agentSkillRepo }) as never);

    await asPrivate(svc).updateSkillMetrics("run-1", true);

    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("increments success and checks archival for each deduplicated skill id on a successful run", async () => {
    const eventRepo = {
      create: vi.fn(),
      findByRunId: vi.fn().mockResolvedValue([
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1", "s2"] }, createdAt: new Date() },
        { id: "e2", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1"] }, createdAt: new Date() },
        { id: "e3", runId: "run-1", eventType: "OTHER", source: "orchestrator", payloadJson: {}, createdAt: new Date() },
      ]),
    };
    const updatedSkill = { id: "s1" };
    const agentSkillRepo = {
      incrementSuccess: vi.fn().mockResolvedValue(updatedSkill),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new OrchestratorService(buildMinimalDeps({ eventRepo, agentSkillRepo }) as never);

    await asPrivate(svc).updateSkillMetrics("run-1", true);

    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("s1");
    expect(agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("s2");
    expect(agentSkillRepo.incrementFailure).not.toHaveBeenCalled();
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
  });

  it("increments failure for each skill id on a failed run", async () => {
    const eventRepo = {
      create: vi.fn(),
      findByRunId: vi.fn().mockResolvedValue([
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1"] }, createdAt: new Date() },
      ]),
    };
    const agentSkillRepo = {
      incrementSuccess: vi.fn(),
      incrementFailure: vi.fn().mockResolvedValue({ id: "s1" }),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new OrchestratorService(buildMinimalDeps({ eventRepo, agentSkillRepo }) as never);

    await asPrivate(svc).updateSkillMetrics("run-1", false);

    expect(agentSkillRepo.incrementFailure).toHaveBeenCalledWith("s1");
    expect(agentSkillRepo.incrementSuccess).not.toHaveBeenCalled();
  });

  it("logs a warning and continues when updating one skill's metric fails", async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    const eventRepo = {
      create: vi.fn(),
      findByRunId: vi.fn().mockResolvedValue([
        { id: "e1", runId: "run-1", eventType: "SKILL_INJECTION", source: "orchestrator", payloadJson: { skillIds: ["s1", "s2"] }, createdAt: new Date() },
      ]),
    };
    const agentSkillRepo = {
      incrementSuccess: vi
        .fn()
        .mockRejectedValueOnce(new Error("db down"))
        .mockResolvedValueOnce({ id: "s2" }),
      incrementFailure: vi.fn(),
      archiveIfLowUtility: vi.fn().mockResolvedValue(undefined),
    };
    const svc = new OrchestratorService(buildMinimalDeps({ eventRepo, agentSkillRepo, logger }) as never);

    await asPrivate(svc).updateSkillMetrics("run-1", true);

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "s1", error: "db down" }),
      "Failed to update skill metric",
    );
    // s2 should still be processed after s1's failure
    expect(agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(1);
  });
});
