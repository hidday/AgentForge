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
  title: "Fix the bug",
  description: "Something is broken",
  labels: ["bug"],
  priority: 2,
};

const validRepo = {
  name: "acme/backend",
  defaultBranch: "main",
  workingBranch: "lin-1-fix-the-bug",
  repoPath: "./workspace",
  allowedPaths: ["src/"],
  protectedPaths: [".github/"],
};

const validConstraints = {
  requiredChecks: ["lint", "test"],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: [],
  mustNotTouch: ["prisma/migrations/"],
};

describe("IssueSchema", () => {
  it("accepts a valid issue with optional fields omitted", () => {
    const result = IssueSchema.safeParse(validIssue);
    expect(result.success).toBe(true);
  });

  it("accepts project and cycle when provided", () => {
    const result = IssueSchema.safeParse({ ...validIssue, project: "Platform", cycle: "Sprint 1" });
    expect(result.success).toBe(true);
  });

  it.each([-1, 5])("rejects priority %d outside the 0-4 range", (priority) => {
    const result = IssueSchema.safeParse({ ...validIssue, priority });
    expect(result.success).toBe(false);
  });

  it.each([0, 4])("accepts the priority boundary value %d", (priority) => {
    const result = IssueSchema.safeParse({ ...validIssue, priority });
    expect(result.success).toBe(true);
  });

  it("rejects a non-integer priority", () => {
    const result = IssueSchema.safeParse({ ...validIssue, priority: 1.5 });
    expect(result.success).toBe(false);
  });

  it("rejects an issue missing a required field", () => {
    const { title: _title, ...withoutTitle } = validIssue;
    const result = IssueSchema.safeParse(withoutTitle);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((issue) => issue.path.includes("title"))).toBe(true);
    }
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a valid repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepo).success).toBe(true);
  });

  it("rejects a repo config with a non-array allowedPaths", () => {
    const result = RepoConfigSchema.safeParse({ ...validRepo, allowedPaths: "src/" });
    expect(result.success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts valid constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints).success).toBe(true);
  });

  it.each([0, -1])("rejects a non-positive maxFilesChanged value of %d", (maxFilesChanged) => {
    const result = ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged });
    expect(result.success).toBe(false);
  });

  it.each([0, -1])("rejects a non-positive maxDiffLines value of %d", (maxDiffLines) => {
    const result = ConstraintsSchema.safeParse({ ...validConstraints, maxDiffLines });
    expect(result.success).toBe(false);
  });
});

describe("RelatedIssueSchema / RelatedContextSchema", () => {
  const relatedIssue = {
    id: "LIN-2",
    title: "Parent issue",
    description: "Parent description",
    state: "In Progress",
    labels: [],
    priority: 1,
  };

  it("accepts a related issue without the optional identifier/url", () => {
    expect(RelatedIssueSchema.safeParse(relatedIssue).success).toBe(true);
  });

  it("accepts a related issue with identifier and url", () => {
    const result = RelatedIssueSchema.safeParse({
      ...relatedIssue,
      identifier: "LIN-2",
      url: "https://linear.app/acme/issue/LIN-2",
    });
    expect(result.success).toBe(true);
  });

  it("accepts related context with no parent and empty blockers", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [] });
    expect(result.success).toBe(true);
  });

  it("accepts related context with a parent and blockers", () => {
    const result = RelatedContextSchema.safeParse({
      parent: relatedIssue,
      blockers: [relatedIssue],
    });
    expect(result.success).toBe(true);
  });

  it("rejects related context missing the required blockers array", () => {
    const result = RelatedContextSchema.safeParse({});
    expect(result.success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("accepts a full, valid task bundle without relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["All tests pass"],
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
  });

  it("accepts a task bundle with relatedContext present", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["All tests pass"],
      relatedContext: { blockers: [] },
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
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
    if (!result.success) {
      expect(result.error.issues[0]?.path).toEqual(["issue", "priority"]);
    }
  });

  it("rejects a task bundle missing definitionOfDone entirely", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });
});
