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
    summary: "summary",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [],
    testPlan: "test plan",
    confidence: 0.8,
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "done",
    filesChanged: [],
    checks: {
      lint: { status: "pass", details: "" },
      typecheck: { status: "pass", details: "" },
      tests: { status: "pass", details: "" },
    },
    notes: [],
    prDraftCreated: true,
    score: 1,
    scoreRationale: "",
    ...overrides,
  };
}

function makeReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "review-1",
    summary: "looks good",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function makeTaskBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: {
      id: "LIN-1",
      title: "Issue",
      description: "desc",
      labels: [],
      priority: 2,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "work",
      repoPath: "/repo",
      allowedPaths: [],
      protectedPaths: ["infra/", "secrets.env"],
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

  it("allows re-planning from Planning", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Planning }))).not.toThrow();
  });

  it("rejects planning from any other state", () => {
    expect(() => engine.assertCanPlan(makeRun({ state: RunState.Implementing }))).toThrow(
      PolicyViolationError,
    );
    try {
      engine.assertCanPlan(makeRun({ state: RunState.Implementing }));
    } catch (err) {
      expect((err as PolicyViolationError).rule).toBe("plan_requires_todo_or_planning_state");
    }
  });
});

describe("PolicyEngine.assertCanExecute", () => {
  const engine = new PolicyEngine();

  it("rejects when not in Implementing state", () => {
    const run = makeRun({ state: RunState.Todo, approvedPlanVersion: 1 });
    expect(() => engine.assertCanExecute(run, makePlan({ planVersion: 1 }))).toThrow(
      PolicyViolationError,
    );
  });

  it("rejects when approvedPlanVersion is not set", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: null });
    expect(() => engine.assertCanExecute(run, makePlan({ planVersion: 1 }))).toThrowError(
      /explicit plan approval/,
    );
  });

  it("rejects when there is no plan artifact", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    expect(() => engine.assertCanExecute(run, null)).toThrowError(/without a plan artifact/);
  });

  it("rejects when plan version does not match the approved version", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    expect(() => engine.assertCanExecute(run, makePlan({ planVersion: 1 }))).toThrowError(
      /version mismatch/,
    );
  });

  it("allows execution when state, approval, and plan version all line up", () => {
    const run = makeRun({ state: RunState.Implementing, approvedPlanVersion: 3 });
    expect(() => engine.assertCanExecute(run, makePlan({ planVersion: 3 }))).not.toThrow();
  });
});

describe("PolicyEngine.assertCanReview", () => {
  const engine = new PolicyEngine();

  it("rejects when not in AIReview state", () => {
    const run = makeRun({ state: RunState.Implementing, prNumber: 1 });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).toThrow(
      PolicyViolationError,
    );
  });

  it("rejects when there is no PR", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: null });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).toThrowError(
      /without an existing PR/,
    );
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 1 });
    expect(() => engine.assertCanReview(run, null)).toThrowError(
      /without a completed execution report/,
    );
  });

  it("allows review when state, PR and execution report are present", () => {
    const run = makeRun({ state: RunState.AIReview, prNumber: 1 });
    expect(() => engine.assertCanReview(run, makeExecutionReport())).not.toThrow();
  });
});

describe("PolicyEngine.assertCanRemediate", () => {
  const engine = new PolicyEngine();

  it("rejects when not in AddressingReview state", () => {
    const run = makeRun({ state: RunState.AIReview });
    expect(() =>
      engine.assertCanRemediate(
        run,
        makeReview({ overallVerdict: "changes_requested", findings: [
          { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
        ] }),
      ),
    ).toThrow(PolicyViolationError);
  });

  it("rejects when there is no review artifact", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() => engine.assertCanRemediate(run, null)).toThrowError(
      /without a review artifact/,
    );
  });

  it("rejects when the review verdict is not changes_requested", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() =>
      engine.assertCanRemediate(run, makeReview({ overallVerdict: "approved" })),
    ).toThrowError(/must be "changes_requested"/);
  });

  it("rejects when the review has no findings", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() =>
      engine.assertCanRemediate(
        run,
        makeReview({ overallVerdict: "changes_requested", findings: [] }),
      ),
    ).toThrowError(/without review findings/);
  });

  it("allows remediation when state, verdict, and findings are all valid", () => {
    const run = makeRun({ state: RunState.AddressingReview });
    expect(() =>
      engine.assertCanRemediate(
        run,
        makeReview({
          overallVerdict: "changes_requested",
          findings: [
            { id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" },
          ],
        }),
      ),
    ).not.toThrow();
  });
});

describe("PolicyEngine.assertCanMarkReady", () => {
  const engine = new PolicyEngine();

  it("rejects when there is no PR", () => {
    const run = makeRun({ prNumber: null });
    expect(() => engine.assertCanMarkReady(run, makeReview(), makeExecutionReport())).toThrowError(
      /without an existing PR/,
    );
  });

  it("rejects when there is no execution report", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() => engine.assertCanMarkReady(run, makeReview(), null)).toThrowError(
      /without execution report/,
    );
  });

  it.each(["lint", "typecheck", "tests"] as const)(
    "rejects when the %s check failed",
    (check) => {
      const run = makeRun({ prNumber: 1 });
      const report = makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "" },
          typecheck: { status: "pass", details: "" },
          tests: { status: "pass", details: "" },
          [check]: { status: "fail", details: "boom" },
        },
      });
      expect(() => engine.assertCanMarkReady(run, makeReview(), report)).toThrowError(
        /failing checks/,
      );
    },
  );

  it("rejects when there is no review", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() => engine.assertCanMarkReady(run, null, makeExecutionReport())).toThrowError(
      /without a review/,
    );
  });

  it("rejects when the review verdict is not approved", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() =>
      engine.assertCanMarkReady(
        run,
        makeReview({ overallVerdict: "changes_requested" }),
        makeExecutionReport(),
      ),
    ).toThrowError(/must be "approved"/);
  });

  it("rejects when there are unresolved blocker findings", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() =>
      engine.assertCanMarkReady(
        run,
        makeReview({
          overallVerdict: "approved",
          findings: [
            { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
            { id: "f2", severity: "nit", type: "style", file: "b.ts", title: "t2", details: "d2" },
          ],
        }),
        makeExecutionReport(),
      ),
    ).toThrowError(/1 unresolved blocker findings/);
  });

  it("allows marking ready when PR, checks, review, and no blockers all line up", () => {
    const run = makeRun({ prNumber: 1 });
    expect(() =>
      engine.assertCanMarkReady(
        run,
        makeReview({
          overallVerdict: "approved",
          findings: [
            { id: "f1", severity: "nit", type: "style", file: "b.ts", title: "t2", details: "d2" },
          ],
        }),
        makeExecutionReport(),
      ),
    ).not.toThrow();
  });
});

describe("PolicyEngine.assertExecutorPaths", () => {
  const engine = new PolicyEngine();

  it("rejects a change that touches a protected path prefix", () => {
    const bundle = makeTaskBundle();
    expect(() => engine.assertExecutorPaths(["infra/deploy.yml"], bundle)).toThrowError(
      /protected path/,
    );
  });

  it("rejects when more files changed than the max allowed", () => {
    const bundle = makeTaskBundle();
    expect(() =>
      engine.assertExecutorPaths(["src/a.ts", "src/b.ts", "src/c.ts"], bundle),
    ).toThrowError(/max: 2/);
  });

  it("allows changes within protected-path and max-files limits", () => {
    const bundle = makeTaskBundle();
    expect(() => engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle)).not.toThrow();
  });

  it("allows zero files changed", () => {
    const bundle = makeTaskBundle();
    expect(() => engine.assertExecutorPaths([], bundle)).not.toThrow();
  });
});
