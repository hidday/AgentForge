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

describe("buildChatSystemPrompt — optional-field fallbacks", () => {
  it("omits the Linear Issue section entirely when title/identifier/description are all absent", () => {
    const result = buildChatSystemPrompt(
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: undefined, linearIssueDescription: null }),
      [],
    );

    expect(result).not.toContain("## Linear Issue");
  });

  it("renders '(none)' for a missing branch name and PR number", () => {
    const result = buildChatSystemPrompt(makeRun({ branchName: null, prNumber: null }), []);

    expect(result).toContain("**Branch:** (none)");
    expect(result).toContain("**PR Number:** (none)");
  });

  it("falls back to empty-string placeholders for a plan step missing id/title/description", () => {
    const planArtifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: { steps: [{}] },
    });

    const result = buildChatSystemPrompt(makeRun(), [planArtifact]);

    expect(result).toContain("**** : ");
  });


  it("falls back to empty-string placeholders for a review finding missing severity/title/id/details", () => {
    const reviewArtifact = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: { findings: [{}] },
    });

    const result = buildChatSystemPrompt(makeRun(), [reviewArtifact]);

    expect(result).toContain("**[] **");
  });

  it("falls back to '?' for a rejection context missing planVersion/source/mode/feedback", () => {
    const rejectionArtifact = makeArtifact({
      type: "RejectionContext",
      version: 1,
      payloadJson: {},
    });

    const result = buildChatSystemPrompt(makeRun(), [rejectionArtifact]);

    expect(result).toContain("## Rejection Context(s)");
    expect(result).toContain("**Plan v?** (, )");
  });

  it("plan: JSON.stringifies non-string risk and assumption entries", () => {
    const planArtifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        risks: [{ risk: "structured risk" }],
        assumptions: [{ assumption: "structured assumption" }],
      },
    });

    const result = buildChatSystemPrompt(makeRun(), [planArtifact]);

    expect(result).toContain(JSON.stringify({ risk: "structured risk" }));
    expect(result).toContain(JSON.stringify({ assumption: "structured assumption" }));
  });

  it("human answers: falls back to empty-string placeholders when questionId/answer are missing", () => {
    const artifact = makeArtifact({
      type: "HumanAnswers",
      version: 1,
      payloadJson: { answers: [{}] },
    });

    const result = buildChatSystemPrompt(makeRun(), [artifact]);

    expect(result).toContain("## Human Answers");
    expect(result).toContain("**[]:**");
  });

  it("researched answers: falls back to empty-string placeholders when questionId/confidence/answer/sources are missing", () => {
    const artifact = makeArtifact({
      type: "ResearchedAnswers",
      version: 1,
      payloadJson: { answers: [{}] },
    });

    const result = buildChatSystemPrompt(makeRun(), [artifact]);

    expect(result).toContain("**[] ():**");
  });

  it("execution report: falls back to artifact.version, '?' for missing check status, and stringifies non-string filesChanged/notes entries", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      version: 4,
      payloadJson: {
        // executionVersion omitted — must fall back to execReportArtifact.version (4)
        filesChanged: [{ path: "src/foo.ts" }],
        checks: { lint: {}, typecheck: {}, tests: {} },
        notes: [{ note: "structured note" }],
        prDraftCreated: false,
      },
    });

    const result = buildChatSystemPrompt(makeRun(), [artifact]);

    expect(result).toContain("## Execution Report (v4)");
    expect(result).toContain("**Lint:** ?");
    expect(result).toContain(JSON.stringify({ path: "src/foo.ts" }));
    expect(result).toContain(JSON.stringify({ note: "structured note" }));
  });

  it("plan review: includes a summary line when the review has one", () => {
    const reviewArtifact = makeArtifact({
      type: "PlanReview",
      version: 1,
      payloadJson: { summary: "Plan looks solid overall." },
    });

    const result = buildChatSystemPrompt(makeRun(), [reviewArtifact]);

    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("**Summary:** Plan looks solid overall.");
  });

  it("researched answers: includes the sources suffix when an answer has sources", () => {
    const artifact = makeArtifact({
      type: "ResearchedAnswers",
      version: 1,
      payloadJson: {
        answers: [
          {
            questionId: "q1",
            answer: "Use the existing auth middleware.",
            confidence: "high",
            sources: ["src/auth/middleware.ts", "docs/auth.md"],
          },
        ],
      },
    });

    const result = buildChatSystemPrompt(makeRun(), [artifact]);

    expect(result).toContain("_(sources: src/auth/middleware.ts, docs/auth.md)_");
  });

  it("findLatest keeps the current best when a later-ordered artifact has a lower version", () => {
    const older = makeArtifact({ type: "Plan", version: 1, payloadJson: { summary: "old" } });
    const newer = makeArtifact({ type: "Plan", version: 3, payloadJson: { summary: "newest" } });
    const middle = makeArtifact({ type: "Plan", version: 2, payloadJson: { summary: "middle" } });

    // newer appears before middle in the array, so the reduce's "cur > best" branch is false for middle
    const result = buildChatSystemPrompt(makeRun(), [older, newer, middle]);

    expect(result).toContain("newest");
    expect(result).not.toContain("**Summary:** middle");
  });
});
