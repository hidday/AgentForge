import { describe, it, expect } from "vitest";
import {
  TaskBundleSchema,
  IssueSchema,
  RepoConfigSchema,
  ConstraintsSchema,
  RelatedIssueSchema,
  RelatedContextSchema,
} from "../../src/schemas/taskBundle.js";

function validIssue() {
  return {
    id: "issue-1",
    title: "Add login",
    description: "Implement OAuth login",
    labels: ["feature"],
    priority: 2,
  };
}

function validRepo() {
  return {
    name: "widgets",
    defaultBranch: "main",
    workingBranch: "ai/issue-1",
    repoPath: "/repos/widgets",
    allowedPaths: ["src"],
    protectedPaths: [".github"],
  };
}

function validConstraints() {
  return {
    requiredChecks: ["lint", "test"],
    maxFilesChanged: 20,
    maxDiffLines: 500,
    forbiddenPatterns: ["eval("],
    mustNotTouch: [".env"],
  };
}

function validBundle() {
  return {
    issue: validIssue(),
    repo: validRepo(),
    constraints: validConstraints(),
    definitionOfDone: ["Tests pass"],
  };
}

describe("IssueSchema", () => {
  it("accepts a valid issue", () => {
    expect(IssueSchema.safeParse(validIssue()).success).toBe(true);
  });

  it("accepts priority at the boundaries (0 and 4)", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 0 }).success).toBe(true);
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 4 }).success).toBe(true);
  });

  it("rejects priority below 0", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: -1 }).success).toBe(false);
  });

  it("rejects priority above 4", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 5 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 1.5 }).success).toBe(false);
  });

  it("rejects an issue missing a required field", () => {
    const { title: _title, ...rest } = validIssue();
    expect(IssueSchema.safeParse(rest).success).toBe(false);
  });

  it("accepts optional project and cycle when provided", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), project: "Widgets", cycle: "Cycle 4" });
    expect(result.success).toBe(true);
  });

  it("rejects a non-array labels field", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), labels: "feature" }).success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a valid repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepo()).success).toBe(true);
  });

  it("rejects a repo config missing allowedPaths", () => {
    const { allowedPaths: _allowedPaths, ...rest } = validRepo();
    expect(RepoConfigSchema.safeParse(rest).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts valid constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints()).success).toBe(true);
  });

  it("rejects a zero or negative maxFilesChanged", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: 0 }).success).toBe(
      false,
    );
    expect(ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: -5 }).success).toBe(
      false,
    );
  });

  it("rejects a zero or negative maxDiffLines", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints(), maxDiffLines: 0 }).success).toBe(
      false,
    );
  });
});

describe("RelatedIssueSchema / RelatedContextSchema", () => {
  function validRelated() {
    return {
      id: "rel-1",
      title: "Parent",
      description: "Desc",
      state: "Todo",
      labels: [],
      priority: 1,
    };
  }

  it("accepts a related issue without the optional identifier/url", () => {
    expect(RelatedIssueSchema.safeParse(validRelated()).success).toBe(true);
  });

  it("accepts an empty blockers array with no parent", () => {
    expect(RelatedContextSchema.safeParse({ blockers: [] }).success).toBe(true);
  });

  it("accepts a parent plus multiple blockers", () => {
    const result = RelatedContextSchema.safeParse({
      parent: validRelated(),
      blockers: [validRelated(), { ...validRelated(), id: "rel-2" }],
    });
    expect(result.success).toBe(true);
  });

  it("rejects a related issue with an out-of-range priority", () => {
    expect(RelatedIssueSchema.safeParse({ ...validRelated(), priority: 10 }).success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("accepts a minimal valid bundle without relatedContext", () => {
    const result = TaskBundleSchema.safeParse(validBundle());
    expect(result.success).toBe(true);
  });

  it("accepts a full bundle including relatedContext", () => {
    const result = TaskBundleSchema.safeParse({
      ...validBundle(),
      relatedContext: {
        parent: {
          id: "rel-1",
          title: "Parent",
          description: "Desc",
          state: "Todo",
          labels: [],
          priority: 1,
        },
        blockers: [],
      },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a bundle with a malformed nested issue", () => {
    const result = TaskBundleSchema.safeParse({
      ...validBundle(),
      issue: { ...validIssue(), priority: "high" },
    });
    expect(result.success).toBe(false);
  });

  it("rejects a bundle missing definitionOfDone", () => {
    const { definitionOfDone: _definitionOfDone, ...rest } = validBundle();
    expect(TaskBundleSchema.safeParse(rest).success).toBe(false);
  });

  it("rejects a completely malformed payload (not an object)", () => {
    expect(TaskBundleSchema.safeParse("not a bundle").success).toBe(false);
  });

  it("rejects null and undefined", () => {
    expect(TaskBundleSchema.safeParse(null).success).toBe(false);
    expect(TaskBundleSchema.safeParse(undefined).success).toBe(false);
  });
});
