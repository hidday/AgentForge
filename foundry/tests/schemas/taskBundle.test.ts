import { describe, it, expect } from "vitest";
import { TaskBundleSchema } from "../../src/schemas/taskBundle.js";

function makeValidBundle() {
  return {
    issue: {
      id: "LIN-1",
      title: "Fix bug",
      description: "Something is broken",
      labels: ["bug"],
      priority: 2,
    },
    repo: {
      name: "test-repo",
      defaultBranch: "main",
      workingBranch: "ai/lin-1",
      repoPath: "/tmp/test-repo",
      allowedPaths: ["src/"],
      protectedPaths: [],
    },
    constraints: {
      requiredChecks: ["lint", "typecheck"],
      maxFilesChanged: 10,
      maxDiffLines: 500,
      forbiddenPatterns: [],
      mustNotTouch: [],
    },
    definitionOfDone: ["Tests pass"],
  };
}

describe("TaskBundleSchema", () => {
  it("accepts a minimal valid bundle without optional fields", () => {
    const result = TaskBundleSchema.safeParse(makeValidBundle());
    expect(result.success).toBe(true);
  });

  it("accepts a valid bundle with optional issue fields and relatedContext", () => {
    const bundle = makeValidBundle();
    const withOptionals = {
      ...bundle,
      issue: { ...bundle.issue, project: "Project A", cycle: "Cycle 1" },
      relatedContext: {
        parent: {
          id: "LIN-0",
          identifier: "LIN-0",
          title: "Parent issue",
          description: "Parent description",
          state: "In Progress",
          labels: [],
          priority: 1,
          url: "https://linear.app/issue/LIN-0",
        },
        blockers: [
          {
            id: "LIN-2",
            title: "Blocker issue",
            description: "Blocks this work",
            state: "Todo",
            labels: [],
            priority: 0,
          },
        ],
      },
    };
    const result = TaskBundleSchema.safeParse(withOptionals);
    expect(result.success).toBe(true);
  });

  it("rejects a bundle missing a required top-level field", () => {
    const bundle = makeValidBundle() as Record<string, unknown>;
    delete bundle.constraints;
    const result = TaskBundleSchema.safeParse(bundle);
    expect(result.success).toBe(false);
  });

  it("rejects a bundle missing a required nested issue field", () => {
    const bundle = makeValidBundle();
    const invalid = { ...bundle, issue: { ...bundle.issue, title: undefined } };
    const result = TaskBundleSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("rejects wrong types for scalar fields", () => {
    const bundle = makeValidBundle();
    const invalid = { ...bundle, issue: { ...bundle.issue, priority: "high" } };
    const result = TaskBundleSchema.safeParse(invalid);
    expect(result.success).toBe(false);
  });

  it("rejects a priority outside the allowed 0-4 range", () => {
    const bundle = makeValidBundle();
    const tooHigh = { ...bundle, issue: { ...bundle.issue, priority: 5 } };
    const tooLow = { ...bundle, issue: { ...bundle.issue, priority: -1 } };
    expect(TaskBundleSchema.safeParse(tooHigh).success).toBe(false);
    expect(TaskBundleSchema.safeParse(tooLow).success).toBe(false);
  });

  it("rejects a non-integer priority", () => {
    const bundle = makeValidBundle();
    const invalid = { ...bundle, issue: { ...bundle.issue, priority: 1.5 } };
    expect(TaskBundleSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects non-positive maxFilesChanged / maxDiffLines constraints", () => {
    const bundle = makeValidBundle();
    const zeroFiles = {
      ...bundle,
      constraints: { ...bundle.constraints, maxFilesChanged: 0 },
    };
    const negativeLines = {
      ...bundle,
      constraints: { ...bundle.constraints, maxDiffLines: -5 },
    };
    expect(TaskBundleSchema.safeParse(zeroFiles).success).toBe(false);
    expect(TaskBundleSchema.safeParse(negativeLines).success).toBe(false);
  });

  it("rejects labels or allowedPaths that are not arrays of strings", () => {
    const bundle = makeValidBundle();
    const invalid = { ...bundle, issue: { ...bundle.issue, labels: "bug" } };
    expect(TaskBundleSchema.safeParse(invalid).success).toBe(false);

    const invalidRepo = {
      ...bundle,
      repo: { ...bundle.repo, allowedPaths: [1, 2, 3] },
    };
    expect(TaskBundleSchema.safeParse(invalidRepo).success).toBe(false);
  });

  it("rejects relatedContext.blockers that are not an array", () => {
    const bundle = makeValidBundle();
    const invalid = {
      ...bundle,
      relatedContext: { blockers: "not-an-array" },
    };
    expect(TaskBundleSchema.safeParse(invalid).success).toBe(false);
  });

  it("parse() throws for invalid input", () => {
    const bundle = makeValidBundle() as Record<string, unknown>;
    delete bundle.definitionOfDone;
    expect(() => TaskBundleSchema.parse(bundle)).toThrow();
  });
});
