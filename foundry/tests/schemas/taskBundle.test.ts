import { describe, it, expect } from "vitest";
import {
  IssueSchema,
  RepoConfigSchema,
  ConstraintsSchema,
  RelatedIssueSchema,
  RelatedContextSchema,
  TaskBundleSchema,
} from "../../src/schemas/taskBundle.js";

function validIssue() {
  return {
    id: "LIN-1",
    title: "Fix the bug",
    description: "Something is broken",
    labels: ["bug"],
    priority: 2,
  };
}

function validRepo() {
  return {
    name: "test-repo",
    defaultBranch: "main",
    workingBranch: "ai/lin-1",
    repoPath: "/tmp/repo",
    allowedPaths: ["src/"],
    protectedPaths: [],
  };
}

function validConstraints() {
  return {
    requiredChecks: ["lint"],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

describe("IssueSchema", () => {
  it("accepts a valid issue without optional fields", () => {
    const result = IssueSchema.safeParse(validIssue());
    expect(result.success).toBe(true);
  });

  it("accepts priority at the boundaries 0 and 4", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 0 }).success).toBe(true);
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 4 }).success).toBe(true);
  });

  it("rejects priority outside the 0-4 range", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 5 }).success).toBe(false);
    expect(IssueSchema.safeParse({ ...validIssue(), priority: -1 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 1.5 }).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    const { title: _title, ...withoutTitle } = validIssue();
    const result = IssueSchema.safeParse(withoutTitle);
    expect(result.success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a valid repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepo()).success).toBe(true);
  });

  it("rejects a repo config missing allowedPaths", () => {
    const { allowedPaths: _a, ...rest } = validRepo();
    expect(RepoConfigSchema.safeParse(rest).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts valid constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints()).success).toBe(true);
  });

  it("rejects non-positive maxFilesChanged", () => {
    expect(
      ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: 0 }).success,
    ).toBe(false);
  });

  it("rejects non-positive maxDiffLines", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints(), maxDiffLines: -1 }).success).toBe(
      false,
    );
  });
});

describe("RelatedIssueSchema / RelatedContextSchema", () => {
  it("accepts a related issue with only required fields", () => {
    const result = RelatedIssueSchema.safeParse({
      id: "LIN-2",
      title: "Parent issue",
      description: "Parent description",
      state: "In Progress",
      labels: [],
      priority: 1,
    });
    expect(result.success).toBe(true);
  });

  it("accepts a related context with no parent and empty blockers", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [] });
    expect(result.success).toBe(true);
  });

  it("rejects a related context with a malformed blocker", () => {
    const result = RelatedContextSchema.safeParse({
      blockers: [{ id: "LIN-3" }],
    });
    expect(result.success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("accepts a full valid task bundle without relatedContext", () => {
    const result = TaskBundleSchema.safeParse({
      issue: validIssue(),
      repo: validRepo(),
      constraints: validConstraints(),
      definitionOfDone: ["Tests pass"],
    });
    expect(result.success).toBe(true);
  });

  it("accepts a task bundle with relatedContext present", () => {
    const result = TaskBundleSchema.safeParse({
      issue: validIssue(),
      repo: validRepo(),
      constraints: validConstraints(),
      definitionOfDone: [],
      relatedContext: {
        parent: {
          id: "LIN-0",
          title: "Parent",
          description: "desc",
          state: "Todo",
          labels: [],
          priority: 1,
        },
        blockers: [],
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a task bundle with an invalid nested issue", () => {
    const result = TaskBundleSchema.safeParse({
      issue: { ...validIssue(), priority: 99 },
      repo: validRepo(),
      constraints: validConstraints(),
      definitionOfDone: [],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("priority"))).toBe(true);
    }
  });

  it("rejects a task bundle missing the repo field entirely", () => {
    const result = TaskBundleSchema.safeParse({
      issue: validIssue(),
      constraints: validConstraints(),
      definitionOfDone: [],
    });
    expect(result.success).toBe(false);
  });
});
