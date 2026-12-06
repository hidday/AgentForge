import { describe, it, expect } from "vitest";
import { z } from "zod";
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
    title: "Fix the bug",
    description: "Detailed description",
    labels: ["bug"],
    priority: 2,
  };
}

function validRepo() {
  return {
    name: "org/repo",
    defaultBranch: "main",
    workingBranch: "feature/fix",
    repoPath: "/repos/repo",
    allowedPaths: ["src/"],
    protectedPaths: [".github/"],
  };
}

function validConstraints() {
  return {
    requiredChecks: ["tests"],
    maxFilesChanged: 10,
    maxDiffLines: 500,
    forbiddenPatterns: [],
    mustNotTouch: [],
  };
}

function validRelatedIssue() {
  return {
    id: "related-1",
    title: "Parent issue",
    description: "Parent description",
    state: "In Progress",
    labels: ["parent"],
    priority: 1,
  };
}

function validBundle() {
  return {
    issue: validIssue(),
    repo: validRepo(),
    constraints: validConstraints(),
    definitionOfDone: ["All tests pass"],
  };
}

describe("TaskBundleSchema", () => {
  it("parses a fully valid bundle without relatedContext", () => {
    const input = validBundle();
    const result = TaskBundleSchema.parse(input);
    expect(result).toEqual(input);
    expect(result.relatedContext).toBeUndefined();
  });

  it("parses a fully valid bundle with relatedContext including a parent and blockers", () => {
    const input = {
      ...validBundle(),
      relatedContext: {
        parent: { ...validRelatedIssue(), identifier: "ENG-1", url: "https://linear.app/x" },
        blockers: [validRelatedIssue(), { ...validRelatedIssue(), id: "related-2" }],
      },
    };
    const result = TaskBundleSchema.parse(input);
    expect(result.relatedContext?.parent?.identifier).toBe("ENG-1");
    expect(result.relatedContext?.blockers).toHaveLength(2);
  });

  it("parses relatedContext with no parent and an empty blockers array", () => {
    const input = { ...validBundle(), relatedContext: { blockers: [] } };
    const result = TaskBundleSchema.parse(input);
    expect(result.relatedContext?.parent).toBeUndefined();
    expect(result.relatedContext?.blockers).toEqual([]);
  });

  it("throws a ZodError when a required top-level field is missing", () => {
    const input = validBundle() as Record<string, unknown>;
    delete input.repo;
    expect(() => TaskBundleSchema.parse(input)).toThrow(z.ZodError);
  });

  it("throws a ZodError when definitionOfDone is missing", () => {
    const input = validBundle() as Record<string, unknown>;
    delete input.definitionOfDone;
    expect(() => TaskBundleSchema.parse(input)).toThrow(z.ZodError);
  });

  it("throws a ZodError when relatedContext.blockers is missing", () => {
    const input = { ...validBundle(), relatedContext: {} };
    expect(() => TaskBundleSchema.parse(input)).toThrow(z.ZodError);
  });
});

describe("IssueSchema", () => {
  it("accepts project and cycle when present", () => {
    const result = IssueSchema.parse({ ...validIssue(), project: "P1", cycle: "C1" });
    expect(result.project).toBe("P1");
    expect(result.cycle).toBe("C1");
  });

  it("omits project and cycle when absent", () => {
    const result = IssueSchema.parse(validIssue());
    expect(result.project).toBeUndefined();
    expect(result.cycle).toBeUndefined();
  });

  it("rejects a priority below the minimum boundary", () => {
    expect(() => IssueSchema.parse({ ...validIssue(), priority: -1 })).toThrow(z.ZodError);
  });

  it("rejects a priority above the maximum boundary", () => {
    expect(() => IssueSchema.parse({ ...validIssue(), priority: 5 })).toThrow(z.ZodError);
  });

  it("accepts priority at the boundaries (0 and 4)", () => {
    expect(IssueSchema.parse({ ...validIssue(), priority: 0 }).priority).toBe(0);
    expect(IssueSchema.parse({ ...validIssue(), priority: 4 }).priority).toBe(4);
  });

  it("rejects a non-integer priority", () => {
    expect(() => IssueSchema.parse({ ...validIssue(), priority: 2.5 })).toThrow(z.ZodError);
  });

  it("rejects when labels is not an array of strings", () => {
    expect(() => IssueSchema.parse({ ...validIssue(), labels: "bug" })).toThrow(z.ZodError);
  });
});

describe("RepoConfigSchema", () => {
  it("parses a valid repo config", () => {
    expect(RepoConfigSchema.parse(validRepo())).toEqual(validRepo());
  });

  it("throws when a required field is missing", () => {
    const input = validRepo() as Record<string, unknown>;
    delete input.workingBranch;
    expect(() => RepoConfigSchema.parse(input)).toThrow(z.ZodError);
  });
});

describe("ConstraintsSchema", () => {
  it("parses valid constraints", () => {
    expect(ConstraintsSchema.parse(validConstraints())).toEqual(validConstraints());
  });

  it("rejects a non-positive maxFilesChanged", () => {
    expect(() => ConstraintsSchema.parse({ ...validConstraints(), maxFilesChanged: 0 })).toThrow(
      z.ZodError,
    );
  });

  it("rejects a non-positive maxDiffLines", () => {
    expect(() => ConstraintsSchema.parse({ ...validConstraints(), maxDiffLines: -1 })).toThrow(
      z.ZodError,
    );
  });
});

describe("RelatedIssueSchema", () => {
  it("accepts identifier and url when present", () => {
    const result = RelatedIssueSchema.parse({
      ...validRelatedIssue(),
      identifier: "ENG-2",
      url: "https://linear.app/y",
    });
    expect(result.identifier).toBe("ENG-2");
    expect(result.url).toBe("https://linear.app/y");
  });

  it("omits identifier and url when absent", () => {
    const result = RelatedIssueSchema.parse(validRelatedIssue());
    expect(result.identifier).toBeUndefined();
    expect(result.url).toBeUndefined();
  });

  it("throws a ZodError when state is missing", () => {
    const input = validRelatedIssue() as Record<string, unknown>;
    delete input.state;
    expect(() => RelatedIssueSchema.parse(input)).toThrow(z.ZodError);
  });
});

describe("RelatedContextSchema", () => {
  it("parses with both parent and blockers present", () => {
    const result = RelatedContextSchema.parse({
      parent: validRelatedIssue(),
      blockers: [validRelatedIssue()],
    });
    expect(result.parent).toBeDefined();
    expect(result.blockers).toHaveLength(1);
  });

  it("parses with parent absent and blockers empty", () => {
    const result = RelatedContextSchema.parse({ blockers: [] });
    expect(result.parent).toBeUndefined();
    expect(result.blockers).toEqual([]);
  });

  it("throws a ZodError when blockers is missing", () => {
    expect(() => RelatedContextSchema.parse({})).toThrow(z.ZodError);
  });
});
