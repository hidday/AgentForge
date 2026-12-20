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
  id: "ISS-1",
  title: "Fix bug",
  description: "Something is broken",
  labels: ["bug"],
  priority: 2,
};

const validRepo = {
  name: "org/repo",
  defaultBranch: "main",
  workingBranch: "feature/x",
  repoPath: "/work/org/repo",
  allowedPaths: ["src/"],
  protectedPaths: ["prisma/"],
};

const validConstraints = {
  requiredChecks: ["lint"],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: ["eval("],
  mustNotTouch: [".env"],
};

describe("IssueSchema", () => {
  it("accepts priority at the boundaries (0 and 4)", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 0 }).success).toBe(true);
    expect(IssueSchema.safeParse({ ...validIssue, priority: 4 }).success).toBe(true);
  });

  it("rejects priority outside the 0-4 range", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: -1 }).success).toBe(false);
    expect(IssueSchema.safeParse({ ...validIssue, priority: 5 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 1.5 }).success).toBe(false);
  });

  it("treats project and cycle as optional", () => {
    const result = IssueSchema.safeParse(validIssue);
    expect(result.success).toBe(true);
  });

  it("rejects a missing required field", () => {
    const { title: _title, ...withoutTitle } = validIssue;
    expect(IssueSchema.safeParse(withoutTitle).success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a fully populated repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepo).success).toBe(true);
  });

  it("rejects a repo config missing a required path field", () => {
    const { repoPath: _repoPath, ...incomplete } = validRepo;
    expect(RepoConfigSchema.safeParse(incomplete).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("rejects a zero or negative maxFilesChanged", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged: 0 }).success).toBe(false);
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged: -5 }).success).toBe(false);
  });

  it("rejects a zero or negative maxDiffLines", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxDiffLines: 0 }).success).toBe(false);
  });

  it("accepts positive integer limits", () => {
    expect(ConstraintsSchema.safeParse(validConstraints).success).toBe(true);
  });
});

describe("RelatedIssueSchema", () => {
  it("treats identifier and url as optional", () => {
    const result = RelatedIssueSchema.safeParse({
      id: "ISS-2",
      title: "Blocker",
      description: "blocks work",
      state: "Todo",
      labels: [],
      priority: 1,
    });
    expect(result.success).toBe(true);
  });

  it("rejects priority outside range", () => {
    const result = RelatedIssueSchema.safeParse({
      id: "ISS-2",
      title: "Blocker",
      description: "blocks work",
      state: "Todo",
      labels: [],
      priority: 10,
    });
    expect(result.success).toBe(false);
  });
});

describe("RelatedContextSchema", () => {
  it("accepts an empty blockers array with no parent", () => {
    expect(RelatedContextSchema.safeParse({ blockers: [] }).success).toBe(true);
  });

  it("accepts a parent and populated blockers list", () => {
    const relatedIssue = {
      id: "ISS-3",
      title: "Parent",
      description: "parent issue",
      state: "Done",
      labels: [],
      priority: 3,
    };
    const result = RelatedContextSchema.safeParse({ parent: relatedIssue, blockers: [relatedIssue] });
    expect(result.success).toBe(true);
  });
});

describe("TaskBundleSchema", () => {
  it("validates a complete task bundle without relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["Tests pass"],
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
  });

  it("validates a complete task bundle including relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["Tests pass"],
      relatedContext: { blockers: [] },
    };
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(true);
  });

  it("fails when a nested schema is invalid", () => {
    const bundle = {
      issue: { ...validIssue, priority: 99 },
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: [],
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });
});
