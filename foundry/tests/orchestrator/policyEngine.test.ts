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
    branchName: "ai/run-1",
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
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

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "s",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "t", description: "d" }],
    testPlan: "t",
    confidence: 0.9,
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "s",
    filesChanged: [],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "ok",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "s",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 0 },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/tmp",
      allowedPaths: [],
      protectedPaths: ["secrets/"],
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

describe("PolicyEngine.assertCanPlan", () => {
  const policy = new PolicyEngine();

  it("allows planning from Todo", () => {
    expect(() => policy.assertCanPlan(makeRun({ state: RunState.Todo }))).not.toThrow();
  });

  it("allows planning from Planning (retry)", () => {
    expect(() => policy.assertCanPlan(makeRun({ state: RunState.Planning }))).not.toThrow();
  });

  it("rejects planning from any other state", () => {
    expect(() => policy.assertCanPlan(makeRun({ state: RunState.Implementing }))).toThrow(
      PolicyViolationError,
    );
    try {
      policy.assertCanPlan(makeRun({ state: RunState.Implementing }));
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("plan_requires_todo_or_planning_state");
    }
  });
});

describe("PolicyEngine.assertCanExecute", () => {
  const policy = new PolicyEngine();

  it("passes when Implementing, approved, and plan version matches", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    const plan = makePlan({ planVersion: 2 });
    expect(() => policy.assertCanExecute(run, plan)).not.toThrow();
  });

  it("rejects when not Implementing", () => {
    const run = makeRun({ state: RunState.Todo, approvedPlanVersion: 1 });
    expect(() => policy.assertCanExecute(run, makePlan())).toThrowError(
      expect.objectContaining({ rule: "execute_requires_implementing_state" }),
    );
  });

  it("rejects when approvedPlanVersion is not set", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: null });
    expect(() => policy.assertCanExecute(run, makePlan())).toThrowError(
      expect.objectContaining({ rule: "execute_requires_explicit_approval" }),
    );
  });

  it("rejects when there is no plan artifact", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    expect(() => policy.assertCanExecute(run, null)).toThrowError(
      expect.objectContaining({ rule: "execute_requires_plan_artifact" }),
    );
  });

  it("rejects when the plan version does not match the approved version", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    const plan = makePlan({ planVersion: 2 });
    expect(() => policy.assertCanExecute(run, plan)).toThrowError(
      expect.objectContaining({ rule: "execute_plan_version_mismatch" }),
    );
  });
});

describe("PolicyEngine.assertCanReview", () => {
  const policy = new PolicyEngine();

  it("passes when AIReview, has a PR, and has an execution report", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 1 });
    expect(() => policy.assertCanReview(run, makeExecutionReport())).not.toThrow();
  });

  it("rejects when not in AIReview state", () => {
    const run = makeRun({ state: RunState.Todo, prNumber: 1 });
    expect(() => policy.assertCanReview(run, makeExecutionReport())).toThrowError(
      expect.objectContaining({ rule: "review_requires_ai_review_state" }),
    );
  });

  it("rejects when there is no PR", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: null });
    expect(() => policy.assertCanReview(run, makeExecutionReport())).toThrowError(
      expect.objectContaining({ rule: "review_requires_pr" }),
    );
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 1 });
    expect(() => policy.assertCanReview(run, null)).toThrowError(
      expect.objectContaining({ rule: "review_requires_execution_report" }),
    );
  });
});

describe("PolicyEngine.assertCanRemediate", () => {
  const policy = new PolicyEngine();
  const changesRequestedReview = makeReview({
    overallVerdict: "changes_requested",
    findings: [
      { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
    ],
  });

  it("passes when AddressingReview, review has changes_requested verdict and findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() => policy.assertCanRemediate(run, changesRequestedReview)).not.toThrow();
  });

  it("rejects when not in AddressingReview state", () => {
    const run = makeRun({ state: RunState.Todo });
    expect(() => policy.assertCanRemediate(run, changesRequestedReview)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_addressing_review_state" }),
    );
  });

  it("rejects when there is no review", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() => policy.assertCanRemediate(run, null)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_review" }),
    );
  });

  it("rejects when the review verdict is approved (not changes_requested)", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() => policy.assertCanRemediate(run, makeReview({ overallVerdict: "approved" }))).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_changes_requested_verdict" }),
    );
  });

  it("rejects when there are no findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    const review = makeReview({ overallVerdict: "changes_requested", findings: [] });
    expect(() => policy.assertCanRemediate(run, review)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_findings" }),
    );
  });
});

describe("PolicyEngine.assertCanMarkReady", () => {
  const policy = new PolicyEngine();

  it("passes when all conditions are satisfied", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() =>
      policy.assertCanMarkReady(run, makeReview(), makeExecutionReport()),
    ).not.toThrow();
  });

  it("rejects when there is no PR", () => {
    const run = makeRun({ prNumber: null });
    expect(() =>
      policy.assertCanMarkReady(run, makeReview(), makeExecutionReport()),
    ).toThrowError(expect.objectContaining({ rule: "ready_requires_pr" }));
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() => policy.assertCanMarkReady(run, makeReview(), null)).toThrowError(
      expect.objectContaining({ rule: "ready_requires_execution_report" }),
    );
  });

  it.each(["lint", "typecheck", "tests"] as const)(
    "rejects when the %s check is failing",
    (checkName) => {
      const run = makeRun({ prNumber: 1 });
      const report = makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "pass", details: "ok" },
          [checkName]: { status: "fail", details: "broke" },
        },
      });
      expect(() => policy.assertCanMarkReady(run, makeReview(), report)).toThrowError(
        expect.objectContaining({ rule: "ready_requires_green_checks" }),
      );
    },
  );

  it("rejects when there is no review", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() => policy.assertCanMarkReady(run, null, makeExecutionReport())).toThrowError(
      expect.objectContaining({ rule: "ready_requires_review" }),
    );
  });

  it("rejects when the review verdict is not approved", () => {
    const run = makeRun({ prNumber: 1 });
    const review = makeReview({ overallVerdict: "changes_requested" });
    expect(() =>
      policy.assertCanMarkReady(run, review, makeExecutionReport()),
    ).toThrowError(expect.objectContaining({ rule: "ready_requires_approved_verdict" }));
  });

  it("rejects when there are unresolved blocker findings even with an approved verdict", () => {
    const run = makeRun({ prNumber: 1 });
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
      ],
    });
    expect(() =>
      policy.assertCanMarkReady(run, review, makeExecutionReport()),
    ).toThrowError(expect.objectContaining({ rule: "ready_requires_blockers_resolved" }));
  });

  it("allows non-blocker findings (e.g. suggestions) to remain unresolved", () => {
    const run = makeRun({ prNumber: 1 });
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "suggestion", type: "style", file: "a.ts", title: "t", details: "d" },
      ],
    });
    expect(() => policy.assertCanMarkReady(run, review, makeExecutionReport())).not.toThrow();
  });
});

describe("PolicyEngine.assertExecutorPaths", () => {
  const policy = new PolicyEngine();

  it("passes when no files are changed", () => {
    expect(() => policy.assertExecutorPaths([], makeBundle())).not.toThrow();
  });

  it("passes when files are within bounds and not protected", () => {
    expect(() =>
      policy.assertExecutorPaths(["src/a.ts", "src/b.ts"], makeBundle()),
    ).not.toThrow();
  });

  it("rejects when a changed file is under a protected path", () => {
    expect(() =>
      policy.assertExecutorPaths(["secrets/key.pem"], makeBundle()),
    ).toThrowError(expect.objectContaining({ rule: "executor_touched_protected_path" }));
  });

  it("rejects when more files changed than maxFilesChanged allows", () => {
    expect(() =>
      policy.assertExecutorPaths(["a.ts", "b.ts", "c.ts"], makeBundle()),
    ).toThrowError(expect.objectContaining({ rule: "executor_exceeded_max_files" }));
  });

  it("checks the protected-path violation before the file-count violation", () => {
    // 3 files (over the limit of 2) AND one under a protected path -- the
    // protected-path check runs first in assertExecutorPaths.
    expect(() =>
      policy.assertExecutorPaths(["secrets/key.pem", "a.ts", "b.ts"], makeBundle()),
    ).toThrowError(expect.objectContaining({ rule: "executor_touched_protected_path" }));
  });
});
