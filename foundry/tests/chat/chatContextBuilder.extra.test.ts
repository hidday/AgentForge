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

describe("buildChatSystemPrompt - Plan open questions", () => {
  it("renders open questions under the Current Plan section, stringifying non-string entries", () => {
    const planArtifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        summary: "Plan with open questions",
        openQuestions: [
          "Should we support pagination?",
          { id: "q2", question: "Rate limiting needed?" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [planArtifact]);
    expect(result).toContain("**Open Questions:**");
    expect(result).toContain("Should we support pagination?");
    expect(result).toContain('"id":"q2"');
  });
});

describe("buildChatSystemPrompt - PlanReview section", () => {
  it("includes plan review findings with severity, title, id and details", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      version: 1,
      payloadJson: {
        summary: "One blocking concern.",
        findings: [
          { id: "pr1", severity: "high", title: "Missing auth check", details: "No auth on endpoint" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("One blocking concern.");
    expect(result).toContain("[high] Missing auth check");
    expect(result).toContain("(pr1)");
    expect(result).toContain("No auth on endpoint");
  });

  it("omits the PlanReview section when the artifact has a summary but no findings", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      version: 1,
      payloadJson: { summary: "", findings: [] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).not.toContain("## Plan Review Findings");
  });

  it("omits the PlanReview section entirely when no PlanReview artifact exists", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(result).not.toContain("## Plan Review Findings");
  });
});

describe("buildChatSystemPrompt - Code Review (Review artifact) section", () => {
  it("includes code review findings with severity, title, id and details", () => {
    const artifact = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: {
        summary: "Two findings, one minor.",
        findings: [
          { id: "f1", severity: "medium", title: "Unused import", details: "Remove unused import" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Code Review Findings");
    expect(result).toContain("Two findings, one minor.");
    expect(result).toContain("[medium] Unused import");
    expect(result).toContain("(f1)");
    expect(result).toContain("Remove unused import");
  });

  it("omits the Code Review Findings section when summary and findings are both empty", () => {
    const artifact = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: { summary: "", findings: [] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).not.toContain("## Code Review Findings");
  });

  it("omits the Code Review Findings section entirely when no Review artifact exists", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(result).not.toContain("## Code Review Findings");
  });

  it("uses the Review artifact with the highest version when multiple exist", () => {
    const reviewV1 = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: { summary: "Old review", findings: [] },
    });
    const reviewV2 = makeArtifact({
      type: "Review",
      version: 2,
      payloadJson: { summary: "New review", findings: [] },
    });
    const result = buildChatSystemPrompt(makeRun(), [reviewV1, reviewV2]);
    expect(result).toContain("New review");
    expect(result).not.toContain("Old review");
  });
});
