import { describe, it, expect } from "vitest";
import { TaskBundleSchema } from "../../src/schemas/taskBundle.js";

function makeValidBundle() {
  return {
    issue: {
      id: "LIN-1",
      title: "Add auth middleware",
      description: "Implement JWT auth",
      labels: ["backend"],
      priority: 2,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/lin-1",
      repoPath: "/workspace/test-repo",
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
  it("parses a fully valid task bundle", () => {
    const result = TaskBundleSchema.safeParse(makeValidBundle());
    expect(result.success).toBe(true);
  });

  it("accepts an optional relatedContext with a parent and blockers", () => {
    const bundle = {
      ...makeValidBundle(),
      relatedContext: {
        parent: {
          id: "p1",
          identifier: "PRY-100",
          title: "Parent",
          description: "desc",
          state: "In Progress",
          labels: [],
          priority: 1,
          url: "https://linear.app/x",
        },
        blockers: [],
      },
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
  });

  it("rejects a bundle missing a required issue field", () => {
    const bundle = makeValidBundle();
    // @ts-expect-error intentionally omitting a required field to test validation
    delete bundle.issue.title;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects an issue priority outside the 0-4 range", () => {
    const bundle = makeValidBundle();
    bundle.issue.priority = 5;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects non-positive maxFilesChanged / maxDiffLines constraints", () => {
    const bundle = makeValidBundle();
    bundle.constraints.maxFilesChanged = 0;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a bundle missing the repo section entirely", () => {
    const bundle = makeValidBundle() as Partial<ReturnType<typeof makeValidBundle>>;
    delete bundle.repo;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });
});
