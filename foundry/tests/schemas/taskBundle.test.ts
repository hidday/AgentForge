import { describe, it, expect } from "vitest";
import { TaskBundleSchema, IssueSchema, ConstraintsSchema } from "../../src/schemas/taskBundle.js";

function validBundle() {
  return {
    issue: {
      id: "LIN-1",
      title: "Fix bug",
      description: "Something broke",
      labels: ["bug"],
      priority: 2,
    },
    repo: {
      name: "acme/repo",
      defaultBranch: "main",
      workingBranch: "ai/lin-1",
      repoPath: "/tmp/repo",
      allowedPaths: ["src/"],
      protectedPaths: [],
    },
    constraints: {
      requiredChecks: ["lint"],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: ["Tests pass"],
  };
}

describe("TaskBundleSchema", () => {
  it("parses a valid task bundle", () => {
    const result = TaskBundleSchema.safeParse(validBundle());
    expect(result.success).toBe(true);
  });

  it("parses a bundle with optional relatedContext", () => {
    const bundle = {
      ...validBundle(),
      relatedContext: {
        parent: {
          id: "LIN-0",
          title: "Parent issue",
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

  it("rejects a bundle missing required fields", () => {
    const { issue: _issue, ...rest } = validBundle();
    const result = TaskBundleSchema.safeParse(rest);
    expect(result.success).toBe(false);
  });

  it("rejects an issue with priority out of range", () => {
    const bundle = validBundle();
    bundle.issue.priority = 9;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects non-integer maxFilesChanged", () => {
    const bundle = validBundle();
    (bundle.constraints as { maxFilesChanged: number }).maxFilesChanged = 1.5;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });
});

describe("IssueSchema", () => {
  it("accepts optional project and cycle fields", () => {
    const result = IssueSchema.safeParse({
      id: "LIN-1",
      title: "t",
      description: "d",
      labels: [],
      priority: 0,
      project: "Roadmap",
      cycle: "Cycle 5",
    });
    expect(result.success).toBe(true);
  });

  it("rejects a negative priority", () => {
    const result = IssueSchema.safeParse({
      id: "LIN-1",
      title: "t",
      description: "d",
      labels: [],
      priority: -1,
    });
    expect(result.success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("rejects a non-positive maxDiffLines", () => {
    const result = ConstraintsSchema.safeParse({
      requiredChecks: [],
      maxFilesChanged: 5,
      maxDiffLines: 0,
      forbiddenPatterns: [],
      mustNotTouch: [],
    });
    expect(result.success).toBe(false);
  });
});
