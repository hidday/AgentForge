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
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "summary",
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
    summary: "looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: {
      id: "LIN-1",
      title: "title",
      description: "description",
      labels: [],
      priority: 1,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/repo",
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

describe("PolicyEngine.assertCanPlan", () => {
  const engine = new PolicyEngine();

  it("allows planning from Todo", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Todo }))).not.toThrow();
  });

  it("allows planning from Planning (re-entrant plan generation)", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Planning }))).not.toThrow();
  });

  it("rejects planning from any other state", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Implementing }))).toThrow(
      PolicyViolationError,
    );
    try {
      engine.assertCanPlan(makeRun({ state: RunState.Implementing }));
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PolicyViolationError);
      expect((err as PolicyViolationError).rule).toBe("plan_requires_todo_or_planning_state");
    }
  });
});

describe("PolicyEngine.assertCanExecute", () => {
  const engine = new PolicyEngine();

  it("passes when state is Implementing, approval matches the plan version, and a plan exists", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    const plan = makePlan({ planVersion: 2 });
    expect(() => engine.assertCanExecute(run, plan)).not.toThrow();
  });

  it("rejects when state is not Implementing", () => {
    const run = makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: 2 });
    const plan = makePlan({ planVersion: 2 });
    expect(() => engine.assertCanExecute(run, plan)).toThrowError(
      expect.objectContaining({ rule: "execute_requires_implementing_state" }),
    );
  });

  it("rejects when approvedPlanVersion is null", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: null });
    const plan = makePlan({ planVersion: 2 });
    expect(() => engine.assertCanExecute(run, plan)).toThrowError(
      expect.objectContaining({ rule: "execute_requires_explicit_approval" }),
    );
  });

  it("treats approvedPlanVersion of 0 as unset (uses == null, not falsy check bypass)", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 0 });
    const plan = makePlan({ planVersion: 0 });
    expect(() => engine.assertCanExecute(run, plan)).not.toThrow();
  });

  it("rejects when there is no plan artifact", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    expect(() => engine.assertCanExecute(run, null)).toThrowError(
      expect.objectContaining({ rule: "execute_requires_plan_artifact" }),
    );
  });

  it("rejects when the plan's version does not match the approved version", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    const plan = makePlan({ planVersion: 3 });
    expect(() => engine.assertCanExecute(run, plan)).toThrowError(
      expect.objectContaining({ rule: "execute_plan_version_mismatch" }),
    );
  });
});

describe("PolicyEngine.assertCanReview", () => {
  const engine = new PolicyEngine();

  it("passes when state is AIReview, a PR exists, and an execution report exists", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 5 });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).not.toThrow();
  });

  it("rejects when state is not AIReview", () => {
    const run = makeRun({ state: RunState.Implementing, prNumber: 5 });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).toThrowError(
      expect.objectContaining({ rule: "review_requires_ai_review_state" }),
    );
  });

  it("rejects when there is no PR number", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: null });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).toThrowError(
      expect.objectContaining({ rule: "review_requires_pr" }),
    );
  });

  it("rejects when prNumber is 0 (falsy)", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 0 });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).toThrowError(
      expect.objectContaining({ rule: "review_requires_pr" }),
    );
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 5 });
    expect(() => engine.assertCanReview(run, null)).toThrowError(
      expect.objectContaining({ rule: "review_requires_execution_report" }),
    );
  });
});

describe("PolicyEngine.assertCanRemediate", () => {
  const engine = new PolicyEngine();

  it("passes when state is AddressingReview and review requests changes with findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    const review = makeReview({
      overallVerdict: "changes_requested",
      findings: [
        { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
      ],
    });
    expect(() => engine.assertCanRemediate(run, review)).not.toThrow();
  });

  it("rejects when state is not AddressingReview", () => {
    const run = makeRun({ state: RunState.AIReview });
    const review = makeReview({ overallVerdict: "changes_requested", findings: [] });
    expect(() => engine.assertCanRemediate(run, review)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_addressing_review_state" }),
    );
  });

  it("rejects when there is no review artifact", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() => engine.assertCanRemediate(run, null)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_review" }),
    );
  });

  it("rejects when the review verdict is approved (not changes_requested)", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    const review = makeReview({ overallVerdict: "approved" });
    expect(() => engine.assertCanRemediate(run, review)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_changes_requested_verdict" }),
    );
  });

  it("rejects when changes are requested but there are no findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    const review = makeReview({ overallVerdict: "changes_requested", findings: [] });
    expect(() => engine.assertCanRemediate(run, review)).toThrowError(
      expect.objectContaining({ rule: "remediate_requires_findings" }),
    );
  });
});

describe("PolicyEngine.assertCanMarkReady", () => {
  const engine = new PolicyEngine();

  it("passes when PR exists, checks are green, and review is approved with no blockers", () => {
    const run = makeRun({ prNumber: 5 });
    expect(() =>
      engine.assertCanMarkReady(run, makeReview(), makeExecutionReport()),
    ).not.toThrow();
  });

  it("rejects when there is no PR", () => {
    const run = makeRun({ prNumber: null });
    expect(() =>
      engine.assertCanMarkReady(run, makeReview(), makeExecutionReport()),
    ).toThrowError(expect.objectContaining({ rule: "ready_requires_pr" }));
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ prNumber: 5 });
    expect(() => engine.assertCanMarkReady(run, makeReview(), null)).toThrowError(
      expect.objectContaining({ rule: "ready_requires_execution_report" }),
    );
  });

  it.each([["lint"], ["typecheck"], ["tests"]] as const)(
    "rejects when the %s check failed",
    (checkName) => {
      const run = makeRun({ prNumber: 5 });
      const report = makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "" },
          typecheck: { status: "pass", details: "" },
          tests: { status: "pass", details: "" },
          [checkName]: { status: "fail", details: "boom" },
        },
      });
      expect(() => engine.assertCanMarkReady(run, makeReview(), report)).toThrowError(
        expect.objectContaining({ rule: "ready_requires_green_checks" }),
      );
    },
  );

  it("passes when checks are merely skipped, not failed", () => {
    const run = makeRun({ prNumber: 5 });
    const report = makeExecutionReport({
      checks: {
        lint: { status: "skip", details: "" },
        typecheck: { status: "pass", details: "" },
        tests: { status: "pass", details: "" },
      },
    });
    expect(() => engine.assertCanMarkReady(run, makeReview(), report)).not.toThrow();
  });

  it("rejects when there is no review", () => {
    const run = makeRun({ prNumber: 5 });
    expect(() =>
      engine.assertCanMarkReady(run, null, makeExecutionReport()),
    ).toThrowError(expect.objectContaining({ rule: "ready_requires_review" }));
  });

  it("rejects when the review verdict is changes_requested (not approved)", () => {
    const run = makeRun({ prNumber: 5 });
    const review = makeReview({ overallVerdict: "changes_requested" });
    expect(() =>
      engine.assertCanMarkReady(run, review, makeExecutionReport()),
    ).toThrowError(expect.objectContaining({ rule: "ready_requires_approved_verdict" }));
  });

  it("rejects when there are unresolved blocker findings even if verdict is approved", () => {
    const run = makeRun({ prNumber: 5 });
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
        { id: "f2", severity: "nit", type: "style", file: "b.ts", title: "t2", details: "d2" },
      ],
    });
    try {
      engine.assertCanMarkReady(run, review, makeExecutionReport());
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PolicyViolationError);
      expect((err as PolicyViolationError).rule).toBe("ready_requires_blockers_resolved");
      expect((err as PolicyViolationError).message).toContain("1 unresolved blocker findings");
    }
  });

  it("passes when findings exist but none are blockers", () => {
    const run = makeRun({ prNumber: 5 });
    const review = makeReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "nit", type: "style", file: "a.ts", title: "t", details: "d" },
      ],
    });
    expect(() =>
      engine.assertCanMarkReady(run, review, makeExecutionReport()),
    ).not.toThrow();
  });
});

describe("PolicyEngine.assertExecutorPaths", () => {
  const engine = new PolicyEngine();

  it("passes when files are within limits and outside protected paths", () => {
    const bundle = makeBundle();
    expect(() => engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle)).not.toThrow();
  });

  it("rejects when a changed file starts with a protected path prefix", () => {
    const bundle = makeBundle({
      repo: { ...makeBundle().repo, protectedPaths: ["infra/"] },
    });
    try {
      engine.assertExecutorPaths(["infra/terraform.tf"], bundle);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(PolicyViolationError);
      expect((err as PolicyViolationError).rule).toBe("executor_touched_protected_path");
      expect((err as PolicyViolationError).message).toContain("infra/terraform.tf");
    }
  });

  it("rejects when the number of changed files exceeds maxFilesChanged", () => {
    const bundle = makeBundle({
      constraints: { ...makeBundle().constraints, maxFilesChanged: 1 },
    });
    expect(() =>
      engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle),
    ).toThrowError(expect.objectContaining({ rule: "executor_exceeded_max_files" }));
  });

  it("passes at exactly the maxFilesChanged boundary", () => {
    const bundle = makeBundle({
      constraints: { ...makeBundle().constraints, maxFilesChanged: 2 },
    });
    expect(() =>
      engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle),
    ).not.toThrow();
  });

  it("checks protected paths before the file-count limit", () => {
    const bundle = makeBundle({
      repo: { ...makeBundle().repo, protectedPaths: ["infra/"] },
      constraints: { ...makeBundle().constraints, maxFilesChanged: 1 },
    });
    try {
      engine.assertExecutorPaths(["infra/terraform.tf", "src/a.ts"], bundle);
      expect.unreachable();
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("executor_touched_protected_path");
    }
  });

  it("passes with an empty file list regardless of constraints", () => {
    const bundle = makeBundle({
      constraints: { ...makeBundle().constraints, maxFilesChanged: 1 },
    });
    expect(() => engine.assertExecutorPaths([], bundle)).not.toThrow();
  });
});
