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
  return { id: "LIN-1", title: "t", description: "d", labels: ["bug"], priority: 2 };
}

function validRepoConfig() {
  return {
    name: "org/repo",
    defaultBranch: "main",
    workingBranch: "ai/run-1",
    repoPath: "/tmp/repo",
    allowedPaths: ["src/"],
    protectedPaths: ["infra/"],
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

function validRelatedIssue() {
  return { id: "LIN-2", title: "parent", description: "d", state: "Todo", labels: [], priority: 1 };
}

describe("IssueSchema", () => {
  it("accepts a valid issue including optional project/cycle", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), project: "Proj", cycle: "Cycle 1" });
    expect(result.success).toBe(true);
  });

  it("accepts an issue without the optional project/cycle fields", () => {
    expect(IssueSchema.safeParse(validIssue()).success).toBe(true);
  });

  it("rejects a priority outside the 0-4 range", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 5 }).success).toBe(false);
    expect(IssueSchema.safeParse({ ...validIssue(), priority: -1 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 1.5 }).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    const { title: _title, ...withoutTitle } = validIssue();
    expect(IssueSchema.safeParse(withoutTitle).success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a valid repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepoConfig()).success).toBe(true);
  });

  it("rejects when allowedPaths is not an array of strings", () => {
    expect(RepoConfigSchema.safeParse({ ...validRepoConfig(), allowedPaths: "src/" }).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts valid constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints()).success).toBe(true);
  });

  it("rejects a non-positive maxFilesChanged", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: 0 }).success).toBe(false);
  });

  it("rejects a non-positive maxDiffLines", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints(), maxDiffLines: -1 }).success).toBe(false);
  });
});

describe("RelatedIssueSchema / RelatedContextSchema", () => {
  it("accepts a related issue without the optional identifier/url", () => {
    expect(RelatedIssueSchema.safeParse(validRelatedIssue()).success).toBe(true);
  });

  it("accepts a related issue with identifier and url set", () => {
    const result = RelatedIssueSchema.safeParse({
      ...validRelatedIssue(),
      identifier: "LIN-2",
      url: "https://linear.app/issue/LIN-2",
    });
    expect(result.success).toBe(true);
  });

  it("RelatedContextSchema accepts an empty blockers array with no parent", () => {
    expect(RelatedContextSchema.safeParse({ blockers: [] }).success).toBe(true);
  });

  it("RelatedContextSchema accepts a parent and multiple blockers", () => {
    const result = RelatedContextSchema.safeParse({
      parent: validRelatedIssue(),
      blockers: [validRelatedIssue(), { ...validRelatedIssue(), id: "LIN-3" }],
    });
    expect(result.success).toBe(true);
  });
});

describe("TaskBundleSchema", () => {
  function validBundle() {
    return {
      issue: validIssue(),
      repo: validRepoConfig(),
      constraints: validConstraints(),
      definitionOfDone: ["Tests pass"],
    };
  }

  it("accepts a minimal valid bundle with no relatedContext", () => {
    const result = TaskBundleSchema.safeParse(validBundle());
    expect(result.success).toBe(true);
    expect(result.success && result.data.relatedContext).toBeUndefined();
  });

  it("accepts a bundle with relatedContext present", () => {
    const result = TaskBundleSchema.safeParse({
      ...validBundle(),
      relatedContext: { blockers: [validRelatedIssue()] },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a bundle missing a required top-level field", () => {
    const { constraints: _constraints, ...withoutConstraints } = validBundle();
    expect(TaskBundleSchema.safeParse(withoutConstraints).success).toBe(false);
  });

  it("rejects a bundle whose nested issue fails validation", () => {
    const bundle = validBundle();
    expect(
      TaskBundleSchema.safeParse({ ...bundle, issue: { ...bundle.issue, priority: 99 } }).success,
    ).toBe(false);
  });
});
