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
    title: "Add validation",
    description: "Add request validation middleware",
    labels: ["bug", "api"],
    priority: 2,
  };
}

function validRepo() {
  return {
    name: "acme/backend",
    defaultBranch: "main",
    workingBranch: "ai/lin-1",
    repoPath: "./workspace",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
  };
}

function validConstraints() {
  return {
    requiredChecks: ["lint", "test"],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: ["eval("],
    mustNotTouch: ["prisma/migrations/"],
  };
}

function validRelatedIssue() {
  return {
    id: "p1",
    identifier: "PRY-100",
    title: "Umbrella feature",
    description: "Roll-up effort",
    state: "In Progress",
    labels: ["epic"],
    priority: 2,
    url: "https://linear.app/team/issue/PRY-100",
  };
}

describe("IssueSchema", () => {
  it("accepts a fully populated issue, including optional project/cycle", () => {
    const result = IssueSchema.safeParse({
      ...validIssue(),
      project: "Backend Platform",
      cycle: "Sprint 23",
    });
    expect(result.success).toBe(true);
  });

  it("accepts an issue without the optional project/cycle fields", () => {
    const result = IssueSchema.safeParse(validIssue());
    expect(result.success).toBe(true);
  });

  it("rejects a priority below 0", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), priority: -1 });
    expect(result.success).toBe(false);
  });

  it("rejects a priority above 4", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), priority: 5 });
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), priority: 1.5 });
    expect(result.success).toBe(false);
  });

  it("rejects when labels is not an array of strings", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), labels: "bug" });
    expect(result.success).toBe(false);
  });

  it("rejects when a required string field is missing", () => {
    const { title: _title, ...rest } = validIssue();
    const result = IssueSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a valid repo config", () => {
    const result = RepoConfigSchema.safeParse(validRepo());
    expect(result.success).toBe(true);
  });

  it("rejects when allowedPaths is missing", () => {
    const { allowedPaths: _allowedPaths, ...rest } = validRepo();
    const result = RepoConfigSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("rejects when protectedPaths is not an array", () => {
    const result = RepoConfigSchema.safeParse({ ...validRepo(), protectedPaths: "none" });
    expect(result.success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts valid constraints", () => {
    const result = ConstraintsSchema.safeParse(validConstraints());
    expect(result.success).toBe(true);
  });

  it("rejects a non-positive maxFilesChanged", () => {
    const result = ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: 0 });
    expect(result.success).toBe(false);
  });

  it("rejects a non-positive maxDiffLines", () => {
    const result = ConstraintsSchema.safeParse({ ...validConstraints(), maxDiffLines: -5 });
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer maxFilesChanged", () => {
    const result = ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: 1.2 });
    expect(result.success).toBe(false);
  });
});

describe("RelatedIssueSchema", () => {
  it("accepts a fully populated related issue", () => {
    const result = RelatedIssueSchema.safeParse(validRelatedIssue());
    expect(result.success).toBe(true);
  });

  it("accepts a related issue without optional identifier/url", () => {
    const { identifier: _identifier, url: _url, ...rest } = validRelatedIssue();
    const result = RelatedIssueSchema.safeParse(rest);
    expect(result.success).toBe(true);
  });

  it("rejects an out-of-range priority", () => {
    const result = RelatedIssueSchema.safeParse({ ...validRelatedIssue(), priority: 9 });
    expect(result.success).toBe(false);
  });

  it("rejects a missing state", () => {
    const { state: _state, ...rest } = validRelatedIssue();
    const result = RelatedIssueSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });
});

describe("RelatedContextSchema", () => {
  it("accepts a context with a parent and blockers", () => {
    const result = RelatedContextSchema.safeParse({
      parent: validRelatedIssue(),
      blockers: [validRelatedIssue()],
    });
    expect(result.success).toBe(true);
  });

  it("accepts a context with no parent and an empty blockers array", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [] });
    expect(result.success).toBe(true);
  });

  it("rejects a context missing the required blockers array", () => {
    const result = RelatedContextSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  function validBundle() {
    return {
      issue: validIssue(),
      repo: validRepo(),
      constraints: validConstraints(),
      definitionOfDone: ["All tests pass", "No lint errors"],
    };
  }

  it("accepts a minimal valid bundle without relatedContext", () => {
    const result = TaskBundleSchema.safeParse(validBundle());
    expect(result.success).toBe(true);
  });

  it("accepts a bundle with relatedContext attached", () => {
    const result = TaskBundleSchema.safeParse({
      ...validBundle(),
      relatedContext: { parent: validRelatedIssue(), blockers: [] },
    });
    expect(result.success).toBe(true);
  });

  it("rejects a bundle with an invalid nested issue", () => {
    const bundle = validBundle();
    const result = TaskBundleSchema.safeParse({
      ...bundle,
      issue: { ...bundle.issue, priority: 99 },
    });
    expect(result.success).toBe(false);
  });

  it("rejects a bundle missing definitionOfDone", () => {
    const { definitionOfDone: _definitionOfDone, ...rest } = validBundle();
    const result = TaskBundleSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("rejects a bundle where definitionOfDone is not an array of strings", () => {
    const result = TaskBundleSchema.safeParse({
      ...validBundle(),
      definitionOfDone: [1, 2, 3],
    });
    expect(result.success).toBe(false);
  });
});
