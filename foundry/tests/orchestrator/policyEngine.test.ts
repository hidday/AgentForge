import { describe, it, expect } from "vitest";
import { PolicyEngine } from "../../src/orchestrator/policyEngine.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review, Finding } from "../../src/schemas/review.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "acme/widget",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "do the thing",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [{ id: "s1", title: "Step", description: "desc" }],
    testPlan: "run tests",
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

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "important",
    type: "bug",
    file: "src/a.ts",
    title: "issue",
    details: "details",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "r1",
    summary: "looks fine",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeTaskBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: {
      id: "issue-1",
      title: "Fix thing",
      description: "desc",
      labels: [],
      priority: 2,
    },
    repo: {
      name: "acme/widget",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/repo",
      allowedPaths: ["src/"],
      protectedPaths: ["src/secrets/"],
    },
    constraints: {
      requiredChecks: ["lint"],
      maxFilesChanged: 5,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: ["tests pass"],
    ...overrides,
  };
}

describe("PolicyEngine", () => {
  const engine = new PolicyEngine();

  describe("assertCanPlan", () => {
    it("allows Todo state", () => {
      expect(() => engine.assertCanPlan(makeRun({ state: RunState.Todo }))).not.toThrow();
    });

    it("allows Planning state", () => {
      expect(() => engine.assertCanPlan(makeRun({ state: RunState.Planning }))).not.toThrow();
    });

    it("rejects any other state", () => {
      try {
        engine.assertCanPlan(makeRun({ state: RunState.Implementing }));
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(PolicyViolationError);
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "plan_requires_todo_or_planning_state",
        );
      }
    });
  });

  describe("assertCanExecute", () => {
    it("allows Implementing with matching approved plan version", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
      const plan = makePlan({ planVersion: 1 });
      expect(() => engine.assertCanExecute(run, plan)).not.toThrow();
    });

    it("rejects when not Implementing", () => {
      const run = makeRun({ state: RunState.Planning, approvedPlanVersion: 1 });
      expect(() => engine.assertCanExecute(run, makePlan())).toThrow(PolicyViolationError);
    });

    it("rejects when approvedPlanVersion is null", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: null });
      try {
        engine.assertCanExecute(run, makePlan());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "execute_requires_explicit_approval",
        );
      }
    });

    it("rejects when plan is null", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
      try {
        engine.assertCanExecute(run, null);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "execute_requires_plan_artifact",
        );
      }
    });

    it("rejects when plan version mismatches approved version", () => {
      const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
      const plan = makePlan({ planVersion: 1 });
      try {
        engine.assertCanExecute(run, plan);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "execute_plan_version_mismatch",
        );
      }
    });
  });

  describe("assertCanReview", () => {
    it("allows AIReview state with PR and report", () => {
      const run = makeRun({ state: RunState.AIReview, prNumber: 42 });
      expect(() => engine.assertCanReview(run, makeExecutionReport())).not.toThrow();
    });

    it("rejects when not AIReview state", () => {
      const run = makeRun({ state: RunState.Implementing, prNumber: 42 });
      try {
        engine.assertCanReview(run, makeExecutionReport());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "review_requires_ai_review_state",
        );
      }
    });

    it("rejects when no PR exists", () => {
      const run = makeRun({ state: RunState.AIReview, prNumber: null });
      try {
        engine.assertCanReview(run, makeExecutionReport());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe("review_requires_pr");
      }
    });

    it("rejects when no execution report exists", () => {
      const run = makeRun({ state: RunState.AIReview, prNumber: 42 });
      try {
        engine.assertCanReview(run, null);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "review_requires_execution_report",
        );
      }
    });
  });

  describe("assertCanRemediate", () => {
    it("allows AddressingReview with changes_requested verdict and findings", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      const review = makeReview({ overallVerdict: "changes_requested", findings: [makeFinding()] });
      expect(() => engine.assertCanRemediate(run, review)).not.toThrow();
    });

    it("rejects when not AddressingReview", () => {
      const run = makeRun({ state: RunState.AIReview });
      const review = makeReview({ overallVerdict: "changes_requested", findings: [makeFinding()] });
      try {
        engine.assertCanRemediate(run, review);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "remediate_requires_addressing_review_state",
        );
      }
    });

    it("rejects when review is null", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      try {
        engine.assertCanRemediate(run, null);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "remediate_requires_review",
        );
      }
    });

    it("rejects when verdict is approved (not changes_requested)", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      const review = makeReview({ overallVerdict: "approved", findings: [makeFinding()] });
      try {
        engine.assertCanRemediate(run, review);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "remediate_requires_changes_requested_verdict",
        );
      }
    });

    it("rejects when there are no findings", () => {
      const run = makeRun({ state: RunState.AddressingReview });
      const review = makeReview({ overallVerdict: "changes_requested", findings: [] });
      try {
        engine.assertCanRemediate(run, review);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "remediate_requires_findings",
        );
      }
    });
  });

  describe("assertCanMarkReady", () => {
    it("allows when PR, report, review, and checks are all green/approved", () => {
      const run = makeRun({ prNumber: 42 });
      expect(() =>
        engine.assertCanMarkReady(run, makeReview(), makeExecutionReport()),
      ).not.toThrow();
    });

    it("rejects when no PR exists", () => {
      const run = makeRun({ prNumber: null });
      try {
        engine.assertCanMarkReady(run, makeReview(), makeExecutionReport());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe("ready_requires_pr");
      }
    });

    it("rejects when execution report is missing", () => {
      const run = makeRun({ prNumber: 42 });
      try {
        engine.assertCanMarkReady(run, makeReview(), null);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "ready_requires_execution_report",
        );
      }
    });

    it.each(["lint", "typecheck", "tests"] as const)(
      "rejects when %s check failed",
      (checkName) => {
        const run = makeRun({ prNumber: 42 });
        const report = makeExecutionReport({
          checks: {
            lint: { status: "pass", details: "" },
            typecheck: { status: "pass", details: "" },
            tests: { status: "pass", details: "" },
            [checkName]: { status: "fail", details: "boom" },
          },
        });
        try {
          engine.assertCanMarkReady(run, makeReview(), report);
          expect.unreachable();
        } catch (err) {
          expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
            "ready_requires_green_checks",
          );
        }
      },
    );

    it("rejects when review is missing", () => {
      const run = makeRun({ prNumber: 42 });
      try {
        engine.assertCanMarkReady(run, null, makeExecutionReport());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "ready_requires_review",
        );
      }
    });

    it("rejects when review verdict is not approved", () => {
      const run = makeRun({ prNumber: 42 });
      const review = makeReview({ overallVerdict: "changes_requested" });
      try {
        engine.assertCanMarkReady(run, review, makeExecutionReport());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "ready_requires_approved_verdict",
        );
      }
    });

    it("rejects when there are unresolved blocker findings", () => {
      const run = makeRun({ prNumber: 42 });
      const review = makeReview({
        overallVerdict: "approved",
        findings: [makeFinding({ severity: "blocker" })],
      });
      try {
        engine.assertCanMarkReady(run, review, makeExecutionReport());
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "ready_requires_blockers_resolved",
        );
      }
    });

    it("allows non-blocker findings alongside approved verdict", () => {
      const run = makeRun({ prNumber: 42 });
      const review = makeReview({
        overallVerdict: "approved",
        findings: [makeFinding({ severity: "nit" })],
      });
      expect(() =>
        engine.assertCanMarkReady(run, review, makeExecutionReport()),
      ).not.toThrow();
    });
  });

  describe("assertExecutorPaths", () => {
    it("allows changes within limits and outside protected paths", () => {
      expect(() =>
        engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], makeTaskBundle()),
      ).not.toThrow();
    });

    it("rejects when a changed file is under a protected path", () => {
      const bundle = makeTaskBundle();
      try {
        engine.assertExecutorPaths(["src/secrets/key.ts"], bundle);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(PolicyViolationError);
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "executor_touched_protected_path",
        );
      }
    });

    it("rejects when more files changed than maxFilesChanged allows", () => {
      const bundle = makeTaskBundle({
        constraints: {
          requiredChecks: [],
          maxFilesChanged: 1,
          maxDiffLines: 500,
          forbiddenPatterns: [],
          mustNotTouch: [],
        },
      });
      try {
        engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle);
        expect.unreachable();
      } catch (err) {
        expect((err as InstanceType<typeof PolicyViolationError>).rule).toBe(
          "executor_exceeded_max_files",
        );
      }
    });

    it("allows exactly maxFilesChanged files", () => {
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
        engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle),
      ).not.toThrow();
    });

    it("allows an empty changed-files list", () => {
      expect(() => engine.assertExecutorPaths([], makeTaskBundle())).not.toThrow();
    });
  });
});
