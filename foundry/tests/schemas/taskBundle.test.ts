import { describe, it, expect } from "vitest";
import {
  TaskBundleSchema,
  IssueSchema,
  RepoConfigSchema,
  ConstraintsSchema,
  RelatedContextSchema,
} from "../../src/schemas/taskBundle.js";

function makeValidBundle() {
  return {
    issue: {
      id: "LIN-1",
      title: "Fix the bug",
      description: "It's broken",
      labels: ["bug"],
      priority: 2,
    },
    repo: {
      name: "acme/repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/work/acme-repo",
      allowedPaths: ["src/"],
      protectedPaths: ["infra/"],
    },
    constraints: {
      requiredChecks: ["lint", "test"],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: ["Tests pass"],
  };
}

describe("TaskBundleSchema", () => {
  it("accepts a fully valid bundle without relatedContext", () => {
    const result = TaskBundleSchema.safeParse(makeValidBundle());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.relatedContext).toBeUndefined();
      expect(result.data.issue.priority).toBe(2);
    }
  });

  it("accepts a bundle with an optional relatedContext including a parent and blockers", () => {
    const bundle = {
      ...makeValidBundle(),
      relatedContext: {
        parent: {
          id: "LIN-0",
          title: "Parent epic",
          description: "epic desc",
          state: "In Progress",
          labels: [],
          priority: 1,
        },
        blockers: [
          {
            id: "LIN-2",
            title: "Blocking issue",
            description: "blocks this",
            state: "Todo",
            labels: ["blocker"],
            priority: 0,
          },
        ],
      },
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.relatedContext?.blockers).toHaveLength(1);
      expect(result.data.relatedContext?.parent?.id).toBe("LIN-0");
    }
  });

  it("rejects a bundle missing a required field (repo)", () => {
    const { repo: _omit, ...invalid } = makeValidBundle();
    const result = TaskBundleSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("rejects an issue priority outside the 0-4 range", () => {
    const bundle = makeValidBundle();
    bundle.issue.priority = 5;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    const bundle = makeValidBundle();
    bundle.issue.priority = 1.5;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects maxFilesChanged that is zero or negative", () => {
    const bundle = makeValidBundle();
    bundle.constraints.maxFilesChanged = 0;
    expect(TaskBundleSchema.safeParse(bundle).success).toBe(false);
  });
});

describe("IssueSchema", () => {
  it("allows optional project and cycle to be omitted", () => {
    const result = IssueSchema.safeParse({
      id: "LIN-1",
      title: "t",
      description: "d",
      labels: [],
      priority: 0,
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

describe("RepoConfigSchema", () => {
  it("requires allowedPaths and protectedPaths to be arrays", () => {
    const result = RepoConfigSchema.safeParse({
      name: "r",
      defaultBranch: "main",
      workingBranch: "work",
      repoPath: "/r",
      allowedPaths: "not-an-array",
      protectedPaths: [],
    });
    expect(result.success).toBe(false);
  });
});

describe("ConstraintsSchema", () => {
  it("rejects a non-positive maxDiffLines", () => {
    const result = ConstraintsSchema.safeParse({
      requiredChecks: [],
      maxFilesChanged: 1,
      maxDiffLines: -5,
      forbiddenPatterns: [],
      mustNotTouch: [],
    });
    expect(result.success).toBe(false);
  });
});

describe("RelatedContextSchema", () => {
  it("allows blockers to be an empty array with no parent", () => {
    const result = RelatedContextSchema.safeParse({ blockers: [] });
    expect(result.success).toBe(true);
  });

  it("rejects a related issue with an out-of-range priority", () => {
    const result = RelatedContextSchema.safeParse({
      blockers: [
        {
          id: "LIN-3",
          title: "t",
          description: "d",
          state: "Todo",
          labels: [],
          priority: 9,
        },
      ],
    });
    expect(result.success).toBe(false);
  });
});
