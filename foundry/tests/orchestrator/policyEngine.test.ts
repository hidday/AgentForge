import { describe, it, expect } from "vitest";
import { PolicyEngine } from "../../src/orchestrator/policyEngine.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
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

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "s",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [],
    testPlan: "t",
    confidence: 0.9,
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "done",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "good",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "ok",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

const engine = new PolicyEngine();

describe("PolicyEngine.assertCanPlan", () => {
  it("allows planning from Todo", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Todo }))).not.toThrow();
  });

  it("allows planning from Planning (re-plan)", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Planning }))).not.toThrow();
  });

  it("rejects planning from any other state with a rule code", () => {
    try {
      engine.assertCanPlan(makeRun({ state: RunState.Done }));
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PolicyViolationError);
      expect((err as PolicyViolationError).rule).toBe("plan_requires_todo_or_planning_state");
    }
  });
});

describe("PolicyEngine.assertCanExecute", () => {
  it("passes when state is Implementing, plan is approved, and versions match", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    const plan = makePlan({ planVersion: 2 });
    expect(() => engine.assertCanExecute(run, plan)).not.toThrow();
  });

  it("rejects when state is not Implementing", () => {
    const run = makeRun({ state: RunState.Planning, approvedPlanVersion: 2 });
    expect(() => engine.assertCanExecute(run, makePlan({ planVersion: 2 }))).toThrow(
      PolicyViolationError,
    );
  });

  it("rejects when approvedPlanVersion is not set", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: null });
    try {
      engine.assertCanExecute(run, makePlan());
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("execute_requires_explicit_approval");
    }
  });

  it("rejects when there is no plan artifact", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    try {
      engine.assertCanExecute(run, null);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("execute_requires_plan_artifact");
    }
  });

  it("rejects when the plan version does not match the approved version", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    try {
      engine.assertCanExecute(run, makePlan({ planVersion: 3 }));
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("execute_plan_version_mismatch");
      expect((err as PolicyViolationError).message).toContain("v3");
      expect((err as PolicyViolationError).message).toContain("v2");
    }
  });
});

describe("PolicyEngine.assertCanReview", () => {
  it("passes when in AIReview with a PR and an execution report", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 7 });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).not.toThrow();
  });

  it("rejects when state is not AIReview", () => {
    const run = makeRun({ state: RunState.Implementing, prNumber: 7 });
    try {
      engine.assertCanReview(run, makeExecutionReport());
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("review_requires_ai_review_state");
    }
  });

  it("rejects when there is no PR number", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: null });
    try {
      engine.assertCanReview(run, makeExecutionReport());
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("review_requires_pr");
    }
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 7 });
    try {
      engine.assertCanReview(run, null);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("review_requires_execution_report");
    }
  });
});

describe("PolicyEngine.assertCanRemediate", () => {
  it("passes when in AddressingReview with a changes_requested review containing findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }],
    });
    expect(() => engine.assertCanRemediate(run, review)).not.toThrow();
  });

  it("rejects when state is not AddressingReview", () => {
    const run = makeRun({ state: RunState.AIReview });
    try {
      engine.assertCanRemediate(run, makeReview({ overallVerdict: "changes_requested" }));
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("remediate_requires_addressing_review_state");
    }
  });

  it("rejects when there is no review artifact", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    try {
      engine.assertCanRemediate(run, null);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("remediate_requires_review");
    }
  });

  it("rejects when the review verdict is approved rather than changes_requested", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    try {
      engine.assertCanRemediate(run, makeReview({ overallVerdict: "approved" }));
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe(
        "remediate_requires_changes_requested_verdict",
      );
    }
  });

  it("rejects when changes_requested but there are no findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    try {
      engine.assertCanRemediate(run, makeReview({ overallVerdict: "changes_requested", findings: [] }));
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("remediate_requires_findings");
    }
  });
});

describe("PolicyEngine.assertCanMarkReady", () => {
  const passingReport = makeExecutionReport();
  const approvedReview = makeReview({ overallVerdict: "approved" });

  it("passes when there is a PR, green checks, and an approved review with no blockers", () => {
    const run = makeRun({ prNumber: 9 });
    expect(() => engine.assertCanMarkReady(run, approvedReview, passingReport)).not.toThrow();
  });

  it("rejects without a PR number", () => {
    const run = makeRun({ prNumber: null });
    try {
      engine.assertCanMarkReady(run, approvedReview, passingReport);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_pr");
    }
  });

  it("rejects without an execution report", () => {
    const run = makeRun({ prNumber: 9 });
    try {
      engine.assertCanMarkReady(run, approvedReview, null);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_execution_report");
    }
  });

  it("rejects when lint failed", () => {
    const run = makeRun({ prNumber: 9 });
    const report = makeExecutionReport({
      checks: {
        lint: { status: "fail", details: "" },
        typecheck: { status: "pass", details: "" },
        tests: { status: "pass", details: "" },
      },
    });
    try {
      engine.assertCanMarkReady(run, approvedReview, report);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_green_checks");
    }
  });

  it("rejects when typecheck failed", () => {
    const run = makeRun({ prNumber: 9 });
    const report = makeExecutionReport({
      checks: {
        lint: { status: "pass", details: "" },
        typecheck: { status: "fail", details: "" },
        tests: { status: "pass", details: "" },
      },
    });
    expect(() => engine.assertCanMarkReady(run, approvedReview, report)).toThrow(
      PolicyViolationError,
    );
  });

  it("rejects when tests failed", () => {
    const run = makeRun({ prNumber: 9 });
    const report = makeExecutionReport({
      checks: {
        lint: { status: "pass", details: "" },
        typecheck: { status: "pass", details: "" },
        tests: { status: "fail", details: "" },
      },
    });
    expect(() => engine.assertCanMarkReady(run, approvedReview, report)).toThrow(
      PolicyViolationError,
    );
  });

  it("allows a skipped check (only fail is blocking)", () => {
    const run = makeRun({ prNumber: 9 });
    const report = makeExecutionReport({
      checks: {
        lint: { status: "skip", details: "" },
        typecheck: { status: "pass", details: "" },
        tests: { status: "pass", details: "" },
      },
    });
    expect(() => engine.assertCanMarkReady(run, approvedReview, report)).not.toThrow();
  });

  it("rejects without a review", () => {
    const run = makeRun({ prNumber: 9 });
    try {
      engine.assertCanMarkReady(run, null, passingReport);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_review");
    }
  });

  it("rejects when the review verdict is not approved", () => {
    const run = makeRun({ prNumber: 9 });
    const review = makeReview({ overallVerdict: "changes_requested" });
    try {
      engine.assertCanMarkReady(run, review, passingReport);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_approved_verdict");
    }
  });

  it("rejects when there are unresolved blocker findings, even on an approved verdict", () => {
    const run = makeRun({ prNumber: 9 });
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
        { id: "f2", severity: "nit", type: "style", file: "b.ts", title: "t2", details: "d2" },
      ],
    });
    try {
      engine.assertCanMarkReady(run, review, passingReport);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("ready_requires_blockers_resolved");
      expect((err as PolicyViolationError).message).toContain("1 unresolved blocker");
    }
  });

  it("allows non-blocker findings (nit/suggestion) to remain unresolved", () => {
    const run = makeRun({ prNumber: 9 });
    const review = makeReview({
      overallVerdict: "approved",
      findings: [{ id: "f1", severity: "nit", type: "style", file: "a.ts", title: "t", details: "d" }],
    });
    expect(() => engine.assertCanMarkReady(run, review, passingReport)).not.toThrow();
  });
});

describe("PolicyEngine.assertExecutorPaths", () => {
  function makeBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
    return {
      issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
      repo: {
        name: "test-repo",
        defaultBranch: "main",
        workingBranch: "ai/run-1",
        repoPath: "/tmp",
        allowedPaths: ["src/"],
        protectedPaths: ["infra/"],
      },
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 2,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
      definitionOfDone: [],
      ...overrides,
    };
  }

  it("allows changes within the file limit that avoid protected paths", () => {
    expect(() =>
      engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], makeBundle()),
    ).not.toThrow();
  });

  it("allows exactly maxFilesChanged files (boundary, not exceeding)", () => {
    expect(() => engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], makeBundle())).not.toThrow();
  });

  it("rejects when a changed file is under a protected path", () => {
    try {
      engine.assertExecutorPaths(["infra/deploy.yml"], makeBundle());
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("executor_touched_protected_path");
      expect((err as PolicyViolationError).message).toContain("infra/deploy.yml");
    }
  });

  it("rejects when more than maxFilesChanged files were changed", () => {
    try {
      engine.assertExecutorPaths(["src/a.ts", "src/b.ts", "src/c.ts"], makeBundle());
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("executor_exceeded_max_files");
      expect((err as PolicyViolationError).message).toContain("3 files");
    }
  });

  it("checks the protected-path violation before the file-count violation", () => {
    try {
      engine.assertExecutorPaths(["infra/a.ts", "infra/b.ts", "infra/c.ts"], makeBundle());
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("executor_touched_protected_path");
    }
  });
});
