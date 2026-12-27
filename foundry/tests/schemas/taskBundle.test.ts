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
    id: "LIN-1",
    title: "Fix the bug",
    description: "A description",
    labels: ["bug"],
    priority: 2,
  };
}

function validRepo() {
  return {
    name: "acme/widgets",
    defaultBranch: "main",
    workingBranch: "ai/lin-1",
    repoPath: "/repo",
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

function validBundle() {
  return {
    issue: validIssue(),
    repo: validRepo(),
    constraints: validConstraints(),
    definitionOfDone: ["Tests pass"],
  };
}

describe("IssueSchema", () => {
  it("parses a valid issue", () => {
    const result = IssueSchema.safeParse(validIssue());
    expect(result.success).toBe(true);
  });

  it("accepts optional project and cycle fields", () => {
    const result = IssueSchema.safeParse({
      ...validIssue(),
      project: "proj-1",
      cycle: "cycle-1",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a missing required field", () => {
    const { title: _title, ...rest } = validIssue();
    const result = IssueSchema.safeParse(rest);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes("title"))).toBe(true);
    }
  });

  it("rejects a priority below the minimum (0)", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), priority: -1 });
    expect(result.success).toBe(false);
  });

  it("rejects a priority above the maximum (4)", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), priority: 5 });
    expect(result.success).toBe(false);
  });

  it("accepts priority at the boundaries 0 and 4", () => {
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 0 }).success).toBe(true);
    expect(IssueSchema.safeParse({ ...validIssue(), priority: 4 }).success).toBe(true);
  });

  it("rejects a non-integer priority", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), priority: 1.5 });
    expect(result.success).toBe(false);
  });

  it("rejects a wrong-typed field (labels as string instead of array)", () => {
    const result = IssueSchema.safeParse({ ...validIssue(), labels: "bug" });
    expect(result.success).toBe(false);
  });
});

describe("RepoConfigSchema", () => {
  it("parses a valid repo config", () => {
    expect(RepoConfigSchema.safeParse(validRepo()).success).toBe(true);
  });

  it("rejects a missing required field", () => {
    const { repoPath: _repoPath, ...rest } = validRepo();
    const result = RepoConfigSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("rejects wrong-typed allowedPaths", () => {
    const result = RepoConfigSchema.safeParse({ ...validRepo(), allowedPaths: "src/" });
    expect(result.success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("parses valid constraints", () => {
    expect(ConstraintsSchema.safeParse(validConstraints()).success).toBe(true);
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
    const result = ConstraintsSchema.safeParse({ ...validConstraints(), maxFilesChanged: 1.5 });
    expect(result.success).toBe(false);
  });
});

describe("RelatedIssueSchema", () => {
  const base = {
    id: "p1",
    title: "Parent",
    description: "desc",
    state: "In Progress",
    labels: ["epic"],
    priority: 1,
  };

  it("parses a valid related issue without optional fields", () => {
    expect(RelatedIssueSchema.safeParse(base).success).toBe(true);
  });

  it("accepts optional identifier and url", () => {
    const result = RelatedIssueSchema.safeParse({
      ...base,
      identifier: "PRY-100",
      url: "https://linear.app/team/issue/PRY-100",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a priority out of range", () => {
    const result = RelatedIssueSchema.safeParse({ ...base, priority: 10 });
    expect(result.success).toBe(false);
  });
});

describe("RelatedContextSchema", () => {
  it("parses with only blockers and no parent", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [] });
    expect(result.success).toBe(true);
  });

  it("rejects when blockers is missing (required array)", () => {
    const result = RelatedContextSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejects a malformed blocker entry", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [{ id: "b1" }] });
    expect(result.success).toBe(false);
  });
});

describe("TaskBundleSchema", () => {
  it("parses a fully valid bundle without relatedContext", () => {
    const result = TaskBundleSchema.safeParse(validBundle());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.relatedContext).toBeUndefined();
    }
  });

  it("parses a valid bundle with relatedContext present", () => {
    const bundle = {
      ...validBundle(),
      relatedContext: {
        parent: {
          id: "p1",
          title: "Parent",
          description: "desc",
          state: "In Progress",
          labels: [],
          priority: 1,
        },
        blockers: [],
      },
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
  });

  it("rejects a bundle missing the issue field entirely", () => {
    const { issue: _issue, ...rest } = validBundle();
    const result = TaskBundleSchema.safeParse(rest);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path[0] === "issue")).toBe(true);
    }
  });

  it("rejects a bundle with an invalid nested issue (bad priority)", () => {
    const bundle = { ...validBundle(), issue: { ...validIssue(), priority: 99 } };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.join(".") === "issue.priority")).toBe(true);
    }
  });

  it("rejects a bundle with wrong-typed definitionOfDone", () => {
    const bundle = { ...validBundle(), definitionOfDone: "Tests pass" };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });
});
