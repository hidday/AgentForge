import { describe, it, expect } from "vitest";
import { buildChatSystemPrompt } from "../../src/chat/chatContextBuilder.js";
import type { Run, Artifact } from "../../src/domain/types.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: "Implement the feature",
    linearIssueTitle: "Feature XYZ",
    linearIssueUrl: "https://linear.app/test/issue/ENG-42",
    repo: "test/repo",
    branchName: "feature/xyz",
    prNumber: 99,
    state: "Implementing",
    planVersion: 2,
    approvedPlanVersion: 2,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/workspace/repo",
    latestArtifactVersion: 5,
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-02"),
    ...overrides,
  };
}

function makeArtifact(overrides: Partial<Artifact> & { type: string }): Artifact {
  return {
    id: `artifact-${Math.random()}`,
    runId: "run-1",
    version: 1,
    payloadJson: {},
    rawText: "",
    createdAt: new Date("2024-01-01"),
    ...overrides,
  } as Artifact;
}

describe("buildChatSystemPrompt - PlanReview section", () => {
  it("includes the plan review summary and findings when a PlanReview artifact is present", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      payloadJson: {
        summary: "Plan looks mostly solid.",
        findings: [
          { id: "pr-1", severity: "important", title: "Missing rollback plan", details: "No rollback step" },
        ],
      },
    });

    const prompt = buildChatSystemPrompt(makeRun(), [artifact]);

    expect(prompt).toContain("## Plan Review Findings");
    expect(prompt).toContain("Plan looks mostly solid.");
    expect(prompt).toContain("[important] Missing rollback plan");
    expect(prompt).toContain("(pr-1): No rollback step");
  });

  it("omits the Plan Review Findings section when no PlanReview artifact exists", () => {
    const prompt = buildChatSystemPrompt(makeRun(), []);
    expect(prompt).not.toContain("## Plan Review Findings");
  });

  it("omits the section when the PlanReview artifact has neither summary nor findings", () => {
    const artifact = makeArtifact({ type: "PlanReview", payloadJson: {} });
    const prompt = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(prompt).not.toContain("## Plan Review Findings");
  });

  it("renders only the summary line when findings array is empty", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      payloadJson: { summary: "All good.", findings: [] },
    });
    const prompt = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(prompt).toContain("## Plan Review Findings");
    expect(prompt).toContain("**Summary:** All good.");
  });

  it("falls back to empty-string placeholders for missing finding fields", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      payloadJson: { findings: [{}] },
    });
    const prompt = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(prompt).toContain("**[] ** (): ");
  });
});

describe("buildChatSystemPrompt - Code Review (Review artifact) section", () => {
  it("includes the code review summary and findings when a Review artifact is present", () => {
    const artifact = makeArtifact({
      type: "Review",
      payloadJson: {
        summary: "One blocker found.",
        findings: [
          { id: "f1", severity: "blocker", title: "SQL injection", details: "Unsanitized query param" },
        ],
      },
    });

    const prompt = buildChatSystemPrompt(makeRun(), [artifact]);

    expect(prompt).toContain("## Code Review Findings");
    expect(prompt).toContain("One blocker found.");
    expect(prompt).toContain("[blocker] SQL injection");
    expect(prompt).toContain("(f1): Unsanitized query param");
  });

  it("omits the Code Review Findings section when no Review artifact exists", () => {
    const prompt = buildChatSystemPrompt(makeRun(), []);
    expect(prompt).not.toContain("## Code Review Findings");
  });

  it("omits the section when the Review artifact has neither summary nor findings", () => {
    const artifact = makeArtifact({ type: "Review", payloadJson: {} });
    const prompt = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(prompt).not.toContain("## Code Review Findings");
  });

  it("uses the Review artifact with the highest version when multiple exist", () => {
    const older = makeArtifact({ type: "Review", version: 1, payloadJson: { summary: "Old review" } });
    const newer = makeArtifact({ type: "Review", version: 2, payloadJson: { summary: "New review" } });

    const prompt = buildChatSystemPrompt(makeRun(), [older, newer]);

    expect(prompt).toContain("New review");
    expect(prompt).not.toContain("Old review");
  });
});
