import { describe, it, expect } from "vitest";
import { PolicyEngine } from "../../src/orchestrator/policyEngine.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import { RunState } from "../../src/domain/runState.js";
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

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Done",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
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
    summary: "summary",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeTaskBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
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
      protectedPaths: ["protected/"],
    },
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 3,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: [],
    ...overrides,
  };
}

describe("PolicyEngine", () => {
  const policy = new PolicyEngine();

  describe("assertCanPlan", () => {
    it("allows planning from Todo", () => {
      expect(() => policy.assertCanPlan(makeRun({ state: RunState.Todo }))).not.toThrow();
    });

    it("allows planning from Planning (re-plan)", () => {
      expect(() => policy.assertCanPlan(makeRun({ state: RunState.Planning }))).not.toThrow();
    });

    it("throws PolicyViolationError with rule 'plan_requires_todo_or_planning_state' from any other state", () => {
      const run = makeRun({ state: RunState.AwaitingPlanApproval });
      expect(() => policy.assertCanPlan(run)).toThrow(PolicyViolationError);
      try {
        policy.assertCanPlan(run);
        throw new Error("expected throw");
      } catch (err) {
        expect(err).toBeInstanceOf(PolicyViolationError);
        expect((err as PolicyViolationError).rule).toBe("plan_requires_todo_or_planning_state");
        expect((err as PolicyViolationError).message).toContain(RunState.AwaitingPlanApproval);
      }
    });
  });

  describe("assertCanExecute", () => {
    it("allows execution when state is Implementing, approvedPlanVersion is set, and plan version matches", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
      const plan = makePlan({ planVersion: 2 });
      expect(() => policy.assertCanExecute(run, plan)).not.toThrow();
    });

    it("throws 'execute_requires_implementing_state' when run is not in Implementing", () => {
      const run = makeRun({ state: RunState.AwaitingPlanApproval, approvedPlanVersion: 1 });
      const plan = makePlan({ planVersion: 1 });
      try {
        policy.assertCanExecute(run, plan);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("execute_requires_implementing_state");
      }
    });

    it("throws 'execute_requires_explicit_approval' when approvedPlanVersion is null", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: null });
      const plan = makePlan({ planVersion: 1 });
      try {
        policy.assertCanExecute(run, plan);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("execute_requires_explicit_approval");
      }
    });

    it("throws 'execute_requires_plan_artifact' when plan is null", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
      try {
        policy.assertCanExecute(run, null);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("execute_requires_plan_artifact");
      }
    });

    it("throws 'execute_plan_version_mismatch' when plan.planVersion !== approvedPlanVersion", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
      const plan = makePlan({ planVersion: 3 });
      try {
        policy.assertCanExecute(run, plan);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("execute_plan_version_mismatch");
        expect((err as PolicyViolationError).message).toContain("v3");
        expect((err as PolicyViolationError).message).toContain("v2");
      }
    });
  });

  describe("assertCanReview", () => {
    it("allows review when state is AIReview, prNumber set, and executionReport present", () => {
      const run = makeRun({ state: RunState.AIReview, prNumber: 7 });
      expect(() => policy.assertCanReview(run, makeExecutionReport())).not.toThrow();
    });

    it("throws 'review_requires_ai_review_state' outside AIReview", () => {
      const run = makeRun({ state: RunState.Implementing, prNumber: 7 });
      try {
        policy.assertCanReview(run, makeExecutionReport());
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("review_requires_ai_review_state");
      }
    });

    it("throws 'review_requires_pr' when prNumber is falsy", () => {
      const run = makeRun({ state: RunState.AIReview, prNumber: null });
      try {
        policy.assertCanReview(run, makeExecutionReport());
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("review_requires_pr");
      }
    });

    it("throws 'review_requires_execution_report' when executionReport is null", () => {
      const run = makeRun({ state: RunState.AIReview, prNumber: 7 });
      try {
        policy.assertCanReview(run, null);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("review_requires_execution_report");
      }
    });
  });

  describe("assertCanRemediate", () => {
    it("allows remediation when state is AddressingReview, review present, changes_requested, and has findings", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      const review = makeReview({
        overallVerdict: "changes_requested",
        findings: [
          { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
        ],
      });
      expect(() => policy.assertCanRemediate(run, review)).not.toThrow();
    });

    it("throws 'remediate_requires_addressing_review_state' outside AddressingReview", () => {
      const run = makeRun({ state: RunState.AIReview });
      try {
        policy.assertCanRemediate(run, makeReview({ overallVerdict: "changes_requested", findings: [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }] }));
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("remediate_requires_addressing_review_state");
      }
    });

    it("throws 'remediate_requires_review' when review is null", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      try {
        policy.assertCanRemediate(run, null);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("remediate_requires_review");
      }
    });

    it("throws 'remediate_requires_changes_requested_verdict' when verdict is approved", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      const review = makeReview({ overallVerdict: "approved" });
      try {
        policy.assertCanRemediate(run, review);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe(
          "remediate_requires_changes_requested_verdict",
        );
      }
    });

    it("throws 'remediate_requires_findings' when findings is empty", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      const review = makeReview({ overallVerdict: "changes_requested", findings: [] });
      try {
        policy.assertCanRemediate(run, review);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("remediate_requires_findings");
      }
    });
  });

  describe("assertCanMarkReady", () => {
    function readyRun(): Run {
      return makeRun({ state: RunState.AIReview, prNumber: 7 });
    }

    it("allows marking ready when PR exists, checks are green, and review is approved with no blockers", () => {
      expect(() =>
        policy.assertCanMarkReady(readyRun(), makeReview({ overallVerdict: "approved" }), makeExecutionReport()),
      ).not.toThrow();
    });

    it("throws 'ready_requires_pr' when prNumber is falsy", () => {
      const run = makeRun({ prNumber: null });
      try {
        policy.assertCanMarkReady(run, makeReview(), makeExecutionReport());
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_pr");
      }
    });

    it("throws 'ready_requires_execution_report' when executionReport is null", () => {
      try {
        policy.assertCanMarkReady(readyRun(), makeReview(), null);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_execution_report");
      }
    });

    it("throws 'ready_requires_green_checks' when lint fails", () => {
      const report = makeExecutionReport({
        checks: {
          lint: { status: "fail", details: "lint error" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "pass", details: "ok" },
        },
      });
      try {
        policy.assertCanMarkReady(readyRun(), makeReview(), report);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_green_checks");
      }
    });

    it("throws 'ready_requires_green_checks' when typecheck fails", () => {
      const report = makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "fail", details: "type error" },
          tests: { status: "pass", details: "ok" },
        },
      });
      try {
        policy.assertCanMarkReady(readyRun(), makeReview(), report);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_green_checks");
      }
    });

    it("throws 'ready_requires_green_checks' when tests fail", () => {
      const report = makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "fail", details: "test failure" },
        },
      });
      try {
        policy.assertCanMarkReady(readyRun(), makeReview(), report);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_green_checks");
      }
    });

    it("throws 'ready_requires_review' when review is null", () => {
      try {
        policy.assertCanMarkReady(readyRun(), null, makeExecutionReport());
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_review");
      }
    });

    it("throws 'ready_requires_approved_verdict' when review verdict is changes_requested", () => {
      const review = makeReview({ overallVerdict: "changes_requested" });
      try {
        policy.assertCanMarkReady(readyRun(), review, makeExecutionReport());
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_approved_verdict");
      }
    });

    it("throws 'ready_requires_blockers_resolved' when there are unresolved blocker findings", () => {
      const review = makeReview({
        overallVerdict: "approved",
        findings: [
          { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
        ],
      });
      try {
        policy.assertCanMarkReady(readyRun(), review, makeExecutionReport());
        throw new Error("expected throw");
      } catch (err) {
        expect((err as PolicyViolationError).rule).toBe("ready_requires_blockers_resolved");
        expect((err as PolicyViolationError).message).toContain("1");
      }
    });

    it("allows marking ready when approved with only non-blocker findings", () => {
      const review = makeReview({
        overallVerdict: "approved",
        findings: [
          { id: "f1", severity: "nit", type: "style", file: "a.ts", title: "t", details: "d" },
        ],
      });
      expect(() =>
        policy.assertCanMarkReady(readyRun(), review, makeExecutionReport()),
      ).not.toThrow();
    });
  });

  describe("assertExecutorPaths", () => {
    it("allows changes within allowed limits and outside protected paths", () => {
      const bundle = makeTaskBundle({
        constraints: {
          requiredChecks: [],
          maxFilesChanged: 3,
          maxDiffLines: 500,
          forbiddenPatterns: [],
          mustNotTouch: [],
        },
      });
      expect(() =>
        policy.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle),
      ).not.toThrow();
    });

    it("allows exactly maxFilesChanged files (boundary: at the limit)", () => {
      const bundle = makeTaskBundle({
        constraints: {
          requiredChecks: [],
          maxFilesChanged: 2,
          maxDiffLines: 500,
          forbiddenPatterns: [],
          mustNotTouch: [],
        },
      });
      expect(() =>
        policy.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle),
      ).not.toThrow();
    });

    it("throws 'executor_exceeded_max_files' when one file over the limit", () => {
      const bundle = makeTaskBundle({
        constraints: {
          requiredChecks: [],
          maxFilesChanged: 2,
          maxDiffLines: 500,
          forbiddenPatterns: [],
          mustNotTouch: [],
        },
      });
      try {
        policy.assertExecutorPaths(["src/a.ts", "src/b.ts", "src/c.ts"], bundle);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as import("../../src/utils/errors.js").PolicyViolationError).rule).toBe(
          "executor_exceeded_max_files",
        );
        expect((err as Error).message).toContain("3");
        expect((err as Error).message).toContain("2");
      }
    });

    it("throws 'executor_touched_protected_path' when a changed file is under a protected path prefix", () => {
      const bundle = makeTaskBundle({
        repo: {
          name: "test-repo",
          defaultBranch: "main",
          workingBranch: "ai/lin-1",
          repoPath: "/tmp",
          allowedPaths: ["src/"],
          protectedPaths: ["protected/"],
        },
      });
      try {
        policy.assertExecutorPaths(["protected/secret.ts"], bundle);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as import("../../src/utils/errors.js").PolicyViolationError).rule).toBe(
          "executor_touched_protected_path",
        );
        expect((err as Error).message).toContain("protected/secret.ts");
      }
    });

    it("checks protected paths before the file-count limit (protected path error wins even under the limit)", () => {
      const bundle = makeTaskBundle({
        repo: {
          name: "test-repo",
          defaultBranch: "main",
          workingBranch: "ai/lin-1",
          repoPath: "/tmp",
          allowedPaths: ["src/"],
          protectedPaths: ["protected/"],
        },
        constraints: {
          requiredChecks: [],
          maxFilesChanged: 10,
          maxDiffLines: 500,
          forbiddenPatterns: [],
          mustNotTouch: [],
        },
      });
      try {
        policy.assertExecutorPaths(["protected/secret.ts"], bundle);
        throw new Error("expected throw");
      } catch (err) {
        expect((err as import("../../src/utils/errors.js").PolicyViolationError).rule).toBe(
          "executor_touched_protected_path",
        );
      }
    });
  });
});
