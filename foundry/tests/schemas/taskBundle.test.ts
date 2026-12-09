import { describe, it, expect } from "vitest";
import { TaskBundleSchema } from "../../src/schemas/taskBundle.js";

function makeValidBundle() {
  return {
    issue: {
      id: "LIN-1",
      title: "Add feature",
      description: "Do the thing",
      labels: ["bug"],
      priority: 2,
    },
    repo: {
      name: "acme/repo",
      defaultBranch: "main",
      workingBranch: "ai/run-1",
      repoPath: "/repos/acme",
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
    definitionOfDone: ["All checks pass"],
  };
}

describe("TaskBundleSchema", () => {
  it("accepts a minimal valid bundle without relatedContext", () => {
    const result = TaskBundleSchema.safeParse(makeValidBundle());
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.relatedContext).toBeUndefined();
    }
  });

  it("accepts a bundle with relatedContext including a parent and blockers", () => {
    const bundle = {
      ...makeValidBundle(),
      relatedContext: {
        parent: {
          id: "p1",
          identifier: "PRY-1",
          title: "Parent",
          description: "",
          state: "In Progress",
          labels: [],
          priority: 1,
        },
        blockers: [
          {
            id: "b1",
            title: "Blocker",
            description: "",
            state: "Todo",
            labels: [],
            priority: 0,
          },
        ],
      },
    };
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(true);
  });

  it("rejects an issue with priority out of the 0-4 range", () => {
    const bundle = makeValidBundle();
    bundle.issue.priority = 5;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer maxFilesChanged", () => {
    const bundle = makeValidBundle();
    bundle.constraints.maxFilesChanged = 1.5;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a bundle missing a required top-level field", () => {
    const bundle = makeValidBundle() as Record<string, unknown>;
    delete bundle.definitionOfDone;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a non-positive maxDiffLines constraint", () => {
    const bundle = makeValidBundle();
    bundle.constraints.maxDiffLines = 0;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });
});
