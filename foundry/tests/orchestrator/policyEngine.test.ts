import { describe, it, expect } from "vitest";
import { PolicyEngine } from "../../src/orchestrator/policyEngine.js";
import { RunState } from "../../src/domain/runState.js";
import { PolicyViolationError } from "../../src/utils/errors.js";
import type { Run } from "../../src/domain/types.js";
import type { Plan } from "../../src/schemas/plan.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { Review } from "../../src/schemas/review.js";
import type { TaskBundle } from "../../src/schemas/taskBundle.js";

function buildRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: null,
    state: RunState.Todo,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/work",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function buildPlan(overrides: Partial<Plan> = {}): Plan {
  return {
    planVersion: 1,
    summary: "summary",
    requirementsTraceability: "",
    assumptions: [],
    openQuestions: [],
    risks: [],
    steps: [],
    testPlan: "test plan",
    confidence: 0.9,
    ...overrides,
  };
}

function buildExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "summary",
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

function buildReview(overrides: Partial<Review> = {}): Review {
  return {
    reviewId: "rev-1",
    summary: "summary",
    findings: [],
    overallVerdict: "approved",
    ...overrides,
  };
}

function buildBundle(overrides: Partial<TaskBundle> = {}): TaskBundle {
  return {
    issue: {
      id: "ISS-1",
      title: "t",
      description: "d",
      labels: [],
      priority: 1,
    },
    repo: {
      name: "org/repo",
      defaultBranch: "main",
      workingBranch: "feature/x",
      repoPath: "/work",
      allowedPaths: ["src/"],
      protectedPaths: ["prisma/", ".env"],
    },
    constraints: {
      requiredChecks: [],
      maxFilesChanged: 10,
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
    expect(() => engine.assertCanPlan(buildRun({ state: RunState.Todo }))).not.toThrow();
  });

  it("allows planning from Planning (re-planning)", () => {
    expect(() => engine.assertCanPlan(buildRun({ state: RunState.Planning }))).not.toThrow();
  });

  it("rejects planning from any other state", () => {
    expect(() => engine.assertCanPlan(buildRun({ state: RunState.Implementing }))).toThrow(
      PolicyViolationError,
    );
  });
});

describe("PolicyEngine.assertCanExecute", () => {
  const engine = new PolicyEngine();

  it("rejects when not in Implementing state", () => {
    const run = buildRun({ state: RunState.Todo });
    expect(() => engine.assertCanExecute(run, buildPlan())).toThrow(PolicyViolationError);
  });

  it("rejects when there is no explicit plan approval", () => {
    const run = buildRun({ state: RunState.Implementing, approvedPlanVersion: null });
    expect(() => engine.assertCanExecute(run, buildPlan())).toThrow(
      /without explicit plan approval/,
    );
  });

  it("rejects when there is no plan artifact", () => {
    const run = buildRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    expect(() => engine.assertCanExecute(run, null)).toThrow(/without a plan artifact/);
  });

  it("rejects when the plan version does not match the approved version", () => {
    const run = buildRun({ state: RunState.Implementing, approvedPlanVersion: 2 });
    expect(() => engine.assertCanExecute(run, buildPlan({ planVersion: 1 }))).toThrow(
      /Plan version mismatch/,
    );
  });

  it("allows execution when state, approval, and plan version all line up", () => {
    const run = buildRun({ state: RunState.Implementing, approvedPlanVersion: 1 });
    expect(() => engine.assertCanExecute(run, buildPlan({ planVersion: 1 }))).not.toThrow();
  });
});

describe("PolicyEngine.assertCanReview", () => {
  const engine = new PolicyEngine();

  it("rejects when not in AIReview state", () => {
    const run = buildRun({ state: RunState.Implementing, prNumber: 1 });
    expect(() => engine.assertCanReview(run, buildExecutionReport())).toThrow(
      PolicyViolationError,
    );
  });

  it("rejects when there is no PR number", () => {
    const run = buildRun({ state: RunState.AIReview, prNumber: null });
    expect(() => engine.assertCanReview(run, buildExecutionReport())).toThrow(
      /without an existing PR/,
    );
  });

  it("rejects when there is no execution report", () => {
    const run = buildRun({ state: RunState.AIReview, prNumber: 1 });
    expect(() => engine.assertCanReview(run, null)).toThrow(
      /without a completed execution report/,
    );
  });

  it("allows review when state, PR, and execution report are present", () => {
    const run = buildRun({ state: RunState.AIReview, prNumber: 1 });
    expect(() => engine.assertCanReview(run, buildExecutionReport())).not.toThrow();
  });
});

describe("PolicyEngine.assertCanRemediate", () => {
  const engine = new PolicyEngine();

  it("rejects when not in AddressingReview state", () => {
    const run = buildRun({ state: RunState.AIReview });
    expect(() =>
      engine.assertCanRemediate(run, buildReview({ overallVerdict: "changes_requested" })),
    ).toThrow(PolicyViolationError);
  });

  it("rejects when there is no review artifact", () => {
    const run = buildRun({ state: RunState.AddressingReview });
    expect(() => engine.assertCanRemediate(run, null)).toThrow(/without a review artifact/);
  });

  it("rejects when the review verdict is not changes_requested", () => {
    const run = buildRun({ state: RunState.AddressingReview });
    expect(() =>
      engine.assertCanRemediate(run, buildReview({ overallVerdict: "approved" })),
    ).toThrow(/must be "changes_requested"/);
  });

  it("rejects when there are no findings to remediate", () => {
    const run = buildRun({ state: RunState.AddressingReview });
    expect(() =>
      engine.assertCanRemediate(
        run,
        buildReview({ overallVerdict: "changes_requested", findings: [] }),
      ),
    ).toThrow(/without review findings/);
  });

  it("allows remediation when changes are requested with findings present", () => {
    const run = buildRun({ state: RunState.AddressingReview });
    const review = buildReview({
      overallVerdict: "changes_requested",
      findings: [
        {
          id: "f1",
          severity: "important",
          type: "bug",
          file: "src/a.ts",
          title: "t",
          details: "d",
        },
      ],
    });
    expect(() => engine.assertCanRemediate(run, review)).not.toThrow();
  });
});

describe("PolicyEngine.assertCanMarkReady", () => {
  const engine = new PolicyEngine();

  it("rejects without a PR", () => {
    const run = buildRun({ prNumber: null });
    expect(() => engine.assertCanMarkReady(run, buildReview(), buildExecutionReport())).toThrow(
      /without an existing PR/,
    );
  });

  it("rejects without an execution report", () => {
    const run = buildRun({ prNumber: 1 });
    expect(() => engine.assertCanMarkReady(run, buildReview(), null)).toThrow(
      /without execution report/,
    );
  });

  it.each(["lint", "typecheck", "tests"] as const)(
    "rejects when the %s check failed",
    (checkName) => {
      const run = buildRun({ prNumber: 1 });
      const report = buildExecutionReport({
        checks: {
          lint: { status: "pass", details: "" },
          typecheck: { status: "pass", details: "" },
          tests: { status: "pass", details: "" },
          [checkName]: { status: "fail", details: "boom" },
        },
      });
      expect(() => engine.assertCanMarkReady(run, buildReview(), report)).toThrow(
        /with failing checks/,
      );
    },
  );

  it("rejects without a review", () => {
    const run = buildRun({ prNumber: 1 });
    expect(() => engine.assertCanMarkReady(run, null, buildExecutionReport())).toThrow(
      /without a review/,
    );
  });

  it("rejects when the review verdict is not approved", () => {
    const run = buildRun({ prNumber: 1 });
    const review = buildReview({ overallVerdict: "changes_requested" });
    expect(() => engine.assertCanMarkReady(run, review, buildExecutionReport())).toThrow(
      /must be "approved"/,
    );
  });

  it("rejects when there are unresolved blocker findings", () => {
    const run = buildRun({ prNumber: 1 });
    const review = buildReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d" },
        { id: "f2", severity: "nit", type: "style", file: "a.ts", title: "t", details: "d" },
      ],
    });
    expect(() => engine.assertCanMarkReady(run, review, buildExecutionReport())).toThrow(
      /1 unresolved blocker findings/,
    );
  });

  it("allows marking ready when checks pass, review is approved, and no blockers remain", () => {
    const run = buildRun({ prNumber: 1 });
    const review = buildReview({
      overallVerdict: "approved",
      findings: [
        { id: "f1", severity: "nit", type: "style", file: "a.ts", title: "t", details: "d" },
      ],
    });
    expect(() => engine.assertCanMarkReady(run, review, buildExecutionReport())).not.toThrow();
  });
});

describe("PolicyEngine.assertExecutorPaths", () => {
  const engine = new PolicyEngine();

  it("rejects when a changed file is under a protected path", () => {
    expect(() =>
      engine.assertExecutorPaths(["prisma/schema.prisma"], buildBundle()),
    ).toThrow(/modified protected path/);
  });

  it("allows changes outside protected paths within the file-count limit", () => {
    expect(() =>
      engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], buildBundle()),
    ).not.toThrow();
  });

  it("rejects when the number of changed files exceeds the configured maximum", () => {
    const bundle = buildBundle({
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 1,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    });
    expect(() => engine.assertExecutorPaths(["src/a.ts", "src/b.ts"], bundle)).toThrow(
      /exceeded_max_files|max: 1/,
    );
  });

  it("checks protected paths before the file-count limit", () => {
    const bundle = buildBundle({
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 100,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
    });
    expect(() => engine.assertExecutorPaths([".env"], bundle)).toThrow(
      /modified protected path: .env/,
    );
  });
});
