import { describe, it, expect } from "vitest";
import {
  IssueSchema,
  RepoConfigSchema,
  ConstraintsSchema,
  RelatedIssueSchema,
  RelatedContextSchema,
  TaskBundleSchema,
} from "../../src/schemas/taskBundle.js";

function makeIssue() {
  return {
    id: "LIN-1",
    title: "Add login",
    description: "Implement login flow",
    labels: ["auth"],
    priority: 2,
  };
}

function makeRepo() {
  return {
    name: "acme/repo",
    defaultBranch: "main",
    workingBranch: "ai/lin-1",
    repoPath: "/tmp/repo",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
  };
}

function makeConstraints() {
  return {
    requiredChecks: ["lint", "test"],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function makeRelatedIssue() {
  return {
    id: "LIN-2",
    identifier: "LIN-2",
    title: "Parent",
    description: "Parent desc",
    state: "Todo",
    labels: [],
    priority: 1,
    url: "https://linear.app/x",
  };
}

describe("IssueSchema", () => {
  it("accepts a well-formed issue", () => {
    const result = IssueSchema.safeParse(makeIssue());
    expect(result.success).toBe(true);
  });

  it("accepts optional project/cycle when present, and omits them when absent", () => {
    expect(IssueSchema.safeParse({ ...makeIssue(), project: "Backend", cycle: "S1" }).success).toBe(
      true,
    );
    const result = IssueSchema.safeParse(makeIssue());
    expect(result.success && result.data.project).toBeUndefined();
  });

  it("rejects a priority outside the 0-4 range", () => {
    expect(IssueSchema.safeParse({ ...makeIssue(), priority: 5 }).success).toBe(false);
    expect(IssueSchema.safeParse({ ...makeIssue(), priority: -1 }).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    expect(IssueSchema.safeParse({ ...makeIssue(), priority: 1.5 }).success).toBe(false);
  });

  it("rejects a missing required field", () => {
    const { title: _title, ...withoutTitle } = makeIssue();
    expect(IssueSchema.safeParse(withoutTitle).success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("accepts a well-formed repo config", () => {
    expect(RepoConfigSchema.safeParse(makeRepo()).success).toBe(true);
  });

  it("rejects a repo config missing allowedPaths", () => {
    const { allowedPaths: _a, ...rest } = makeRepo();
    expect(RepoConfigSchema.safeParse(rest).success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("accepts well-formed constraints", () => {
    expect(ConstraintsSchema.safeParse(makeConstraints()).success).toBe(true);
  });

  it("rejects a non-positive maxFilesChanged", () => {
    expect(ConstraintsSchema.safeParse({ ...makeConstraints(), maxFilesChanged: 0 }).success).toBe(
      false,
    );
  });

  it("rejects a non-positive maxDiffLines", () => {
    expect(ConstraintsSchema.safeParse({ ...makeConstraints(), maxDiffLines: -5 }).success).toBe(
      false,
    );
  });
});

describe("RelatedIssueSchema and RelatedContextSchema", () => {
  it("accepts a related issue with all optional fields", () => {
    expect(RelatedIssueSchema.safeParse(makeRelatedIssue()).success).toBe(true);
  });

  it("accepts a related issue without identifier/url (optional)", () => {
    const { identifier: _i, url: _u, ...rest } = makeRelatedIssue();
    expect(RelatedIssueSchema.safeParse(rest).success).toBe(true);
  });

  it("accepts a RelatedContext with a parent and blockers", () => {
    const result = RelatedContextSchema.safeParse({
      parent: makeRelatedIssue(),
      blockers: [makeRelatedIssue()],
    });
    expect(result.success).toBe(true);
  });

  it("accepts a RelatedContext with no parent (optional) and empty blockers", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [] });
    expect(result.success).toBe(true);
  });

  it("rejects a RelatedContext missing blockers entirely", () => {
    expect(RelatedContextSchema.safeParse({}).success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("accepts a full, well-formed task bundle including relatedContext", () => {
    const result = TaskBundleSchema.safeParse({
      issue: makeIssue(),
      repo: makeRepo(),
      constraints: makeConstraints(),
      definitionOfDone: ["All tests pass"],
      relatedContext: { blockers: [] },
    });
    expect(result.success).toBe(true);
  });

  it("accepts a task bundle without relatedContext (optional)", () => {
    const result = TaskBundleSchema.safeParse({
      issue: makeIssue(),
      repo: makeRepo(),
      constraints: makeConstraints(),
      definitionOfDone: [],
    });
    expect(result.success).toBe(true);
    expect(result.success && result.data.relatedContext).toBeUndefined();
  });

  it("rejects a task bundle with an invalid nested issue", () => {
    const result = TaskBundleSchema.safeParse({
      issue: { ...makeIssue(), priority: 99 },
      repo: makeRepo(),
      constraints: makeConstraints(),
      definitionOfDone: [],
    });
    expect(result.success).toBe(false);
  });

  it("rejects a task bundle missing definitionOfDone", () => {
    const result = TaskBundleSchema.safeParse({
      issue: makeIssue(),
      repo: makeRepo(),
      constraints: makeConstraints(),
    });
    expect(result.success).toBe(false);
  });
});
