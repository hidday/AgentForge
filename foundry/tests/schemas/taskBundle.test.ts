import { describe, expect, it } from "vitest";
import { ConstraintsSchema, IssueSchema, RelatedContextSchema, TaskBundleSchema } from "../../src/schemas/taskBundle.js";

const validIssue = {
  id: "issue-1",
  title: "Fix the bug",
  description: "Details",
  labels: ["bug"],
  priority: 2,
};

const validRepo = {
  name: "agentforge",
  defaultBranch: "main",
  workingBranch: "ai/run-1",
  repoPath: "/workspace/agentforge",
  allowedPaths: ["src/"],
  protectedPaths: ["src/generated/"],
};

const validConstraints = {
  requiredChecks: ["lint", "test"],
  maxFilesChanged: 10,
  maxDiffLines: 500,
  forbiddenPatterns: ["eval("],
  mustNotTouch: ["package.json"],
};

describe("IssueSchema", () => {
  it("accepts a well-formed issue", () => {
    expect(IssueSchema.safeParse(validIssue).success).toBe(true);
  });

  it("accepts the optional project/cycle fields", () => {
    const result = IssueSchema.safeParse({ ...validIssue, project: "P-1", cycle: "C-1" });
    expect(result.success).toBe(true);
  });

  it("accepts the boundary priority values 0 and 4", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 0 }).success).toBe(true);
    expect(IssueSchema.safeParse({ ...validIssue, priority: 4 }).success).toBe(true);
  });

  it("rejects a priority outside the 0-4 range", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 5 }).success).toBe(false);
    expect(IssueSchema.safeParse({ ...validIssue, priority: -1 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...validIssue, priority: 1.5 }).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    const { title: _title, ...withoutTitle } = validIssue;
    const result = IssueSchema.safeParse(withoutTitle);
    expect(result.success).toBe(false);
  });

  it("rejects the wrong type for a field", () => {
    expect(IssueSchema.safeParse({ ...validIssue, labels: "bug" }).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts well-formed constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints).success).toBe(true);
  });

  it("rejects a non-positive maxFilesChanged", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged: 0 }).success).toBe(false);
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxFilesChanged: -5 }).success).toBe(false);
  });

  it("rejects a non-positive maxDiffLines", () => {
    expect(ConstraintsSchema.safeParse({ ...validConstraints, maxDiffLines: 0 }).success).toBe(false);
  });
});

describe("RelatedContextSchema", () => {
  it("accepts an empty blockers array with no parent", () => {
    expect(RelatedContextSchema.safeParse({ blockers: [] }).success).toBe(true);
  });

  it("accepts a parent and blockers with required related-issue fields", () => {
    const relatedIssue = {
      id: "rel-1",
      title: "Blocker",
      description: "desc",
      state: "Done",
      labels: [],
      priority: 1,
    };
    const result = RelatedContextSchema.safeParse({ parent: relatedIssue, blockers: [relatedIssue] });
    expect(result.success).toBe(true);
  });

  it("rejects a blocker missing a required field", () => {
    const result = RelatedContextSchema.safeParse({
      blockers: [{ id: "rel-1", title: "Blocker", description: "desc", labels: [], priority: 1 }],
    });
    expect(result.success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("accepts a full, well-formed task bundle without relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["Tests pass"],
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
  });

  it("accepts a task bundle with relatedContext", () => {
    const bundle = {
      issue: validIssue,
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: ["Tests pass"],
      relatedContext: { blockers: [] },
    };
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(true);
  });

  it("rejects a bundle missing a nested required object", () => {
    const bundle = {
      issue: validIssue,
      constraints: validConstraints,
      definitionOfDone: ["Tests pass"],
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a bundle whose nested issue is invalid", () => {
    const bundle = {
      issue: { ...validIssue, priority: 99 },
      repo: validRepo,
      constraints: validConstraints,
      definitionOfDone: [],
    };
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(false);
  });
});
