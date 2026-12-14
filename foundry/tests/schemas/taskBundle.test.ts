import { describe, it, expect } from "vitest";
import {
  IssueSchema,
  RepoConfigSchema,
  ConstraintsSchema,
  RelatedIssueSchema,
  RelatedContextSchema,
  TaskBundleSchema,
} from "../../src/schemas/taskBundle.js";

const validIssue = {
  id: "LIN-1",
  title: "Fix bug",
  description: "desc",
  labels: ["bug"],
  priority: 2,
};

const validRepo = {
  name: "org/repo",
  defaultBranch: "main",
  workingBranch: "feature/x",
  repoPath: "/repos/org-repo",
  allowedPaths: ["src/"],
  protectedPaths: [],
};

const validConstraints = {
  requiredChecks: ["lint"],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: [],
  mustNotTouch: [],
};

const validRelatedIssue = {
  id: "LIN-2",
  title: "Blocker",
  description: "blocks the main issue",
  state: "Todo",
  labels: [],
  priority: 1,
};

describe("IssueSchema", () => {
  it("accepts a fully valid issue, including optional fields", () => {
    expect(
      IssueSchema.safeParse({ ...validIssue, project: "Backend", cycle: "Sprint 1" }).success,
    ).toBe(true);
  });

  it("accepts a valid issue without the optional project/cycle fields", () => {
    expect(IssueSchema.safeParse(validIssue).success).toBe(true);
  });

  it("rejects a priority above the max of 4", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 5 }).success).toBe(false);
  });

  it("rejects a negative priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: -1 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 1.5 }).success).toBe(false);
  });

  it("rejects when a required field is missing", () => {
    const { title: _title, ...withoutTitle } = validIssue;
    expect(IssueSchema.safeParse(withoutTitle).success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a valid repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepo).success).toBe(true);
  });

  it("rejects when allowedPaths is missing", () => {
    const { allowedPaths: _allowedPaths, ...rest } = validRepo;
    expect(RepoConfigSchema.safeParse(rest).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts valid constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints).success).toBe(true);
  });

  it("rejects maxFilesChanged that is zero or negative", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged: 0 }).success).toBe(
      false,
    );
    expect(
      ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged: -5 }).success,
    ).toBe(false);
  });

  it("rejects maxDiffLines that is not a positive integer", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxDiffLines: 1.5 }).success).toBe(
      false,
    );
  });
});

describe("RelatedIssueSchema and RelatedContextSchema", () => {
  it("accepts a valid related issue with and without the optional url/identifier", () => {
    expect(RelatedIssueSchema.safeParse(validRelatedIssue).success).toBe(true);
    expect(
      RelatedIssueSchema.safeParse({
        ...validRelatedIssue,
        identifier: "ENG-2",
        url: "https://linear.app/x",
      }).success,
    ).toBe(true);
  });

  it("accepts a related context with blockers and an optional parent", () => {
    expect(
      RelatedContextSchema.safeParse({
        parent: validRelatedIssue,
        blockers: [validRelatedIssue],
      }).success,
    ).toBe(true);
  });

  it("accepts a related context with an empty blockers array and no parent", () => {
    expect(RelatedContextSchema.safeParse({ blockers: [] }).success).toBe(true);
  });

  it("rejects a related context missing the required blockers array", () => {
    expect(RelatedContextSchema.safeParse({ parent: validRelatedIssue }).success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("accepts a complete, valid task bundle including optional relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["All tests pass"],
      relatedContext: { blockers: [validRelatedIssue] },
    };
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(true);
  });

  it("accepts a valid task bundle without the optional relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: [],
    };
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(true);
  });

  it("rejects a task bundle with an invalid nested issue", () => {
    const bundle = {
      issue: { ...validIssue, priority: 99 },
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: [],
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a task bundle missing the required definitionOfDone field", () => {
    const bundle = { issue: validIssue, repo: validRepo, constraints: validConstraints };
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(false);
  });
});
