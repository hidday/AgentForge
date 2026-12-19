import { describe, it, expect } from "vitest";
import { buildChatSystemPrompt } from "../../src/chat/chatContextBuilder.js";
import type { Run } from "../../src/domain/types.js";
import type { Artifact } from "../../src/domain/types.js";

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

describe("buildChatSystemPrompt", () => {
  it("returns a non-empty string even for a run with zero artifacts", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });

  it("renders '(none)' for branchName and prNumber when both are null", () => {
    const result = buildChatSystemPrompt(makeRun({ branchName: null, prNumber: null }), []);
    expect(result).toContain("**Branch:** (none)");
    expect(result).toContain("**PR Number:** (none)");
  });

  it("omits the Linear Issue section entirely when title, identifier and description are all absent", () => {
    const result = buildChatSystemPrompt(
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueDescription: null }),
      [],
    );
    expect(result).not.toContain("## Linear Issue");
  });

  it("renders only the identifier line when title and description are absent", () => {
    const result = buildChatSystemPrompt(
      makeRun({ linearIssueTitle: null, linearIssueIdentifier: "ENG-7", linearIssueDescription: null }),
      [],
    );
    expect(result).toContain("## Linear Issue");
    expect(result).toContain("**Identifier:** ENG-7");
    expect(result).not.toContain("**Title:**");
    expect(result).not.toContain("**Description:**");
  });

  it("always includes the advisory footer text", () => {
    const result1 = buildChatSystemPrompt(makeRun(), []);
    expect(result1).toContain("READ-ONLY advisory mode");

    const result2 = buildChatSystemPrompt(makeRun({ linearIssueTitle: null }), []);
    expect(result2).toContain("READ-ONLY advisory mode");
  });

  it("returns a string containing the Linear issue title when present", () => {
    const run = makeRun({ linearIssueTitle: "Feature XYZ" });
    const result = buildChatSystemPrompt(run, []);
    expect(result).toContain("Feature XYZ");
  });

  it("omits plan section when no Plan artifact exists", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(result).not.toContain("## Current Plan");
  });

  it("includes plan steps, risks, assumptions when Plan artifact present", () => {
    const planArtifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        summary: "Plan summary",
        steps: [{ id: "s1", title: "Step One", description: "Do step one" }],
        risks: ["Risk A"],
        assumptions: ["Assumption B"],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [planArtifact]);
    expect(result).toContain("## Current Plan");
    expect(result).toContain("Step One");
    expect(result).toContain("Risk A");
    expect(result).toContain("Assumption B");
    expect(result).toContain("Plan summary");
  });

  it("includes plan open questions as bulleted lines, stringifying non-string entries", () => {
    const planArtifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        summary: "Plan summary",
        openQuestions: [
          "Should validation strip unknown fields?",
          { id: "q2", question: "Optional naming convention?" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [planArtifact]);
    expect(result).toContain("**Open Questions:**");
    expect(result).toContain("Should validation strip unknown fields?");
    expect(result).toContain(JSON.stringify({ id: "q2", question: "Optional naming convention?" }));
  });

  it("includes human answers section when HumanAnswers artifact present", () => {
    const artifact = makeArtifact({
      type: "HumanAnswers",
      version: 1,
      payloadJson: {
        answers: [
          { questionId: "q1", answer: "Answer to question 1" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Human Answers");
    expect(result).toContain("Answer to question 1");
  });

  it("includes researched answers section when ResearchedAnswers artifact present", () => {
    const artifact = makeArtifact({
      type: "ResearchedAnswers",
      version: 1,
      payloadJson: {
        summary: "Resolved 1 of 1 open questions using repo conventions.",
        answers: [
          {
            questionId: "q1",
            question: "Should we use camelCase?",
            answer: "Yes, all existing schemas use camelCase.",
            confidence: "high",
            sources: ["src/schemas/foo.ts"],
          },
        ],
        completedAt: "2026-05-17T12:00:00Z",
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Researched Answers");
    expect(result).toContain("AI best-effort, not authoritative");
    expect(result).toContain("Resolved 1 of 1 open questions");
    expect(result).toContain("[q1] (high)");
    expect(result).toContain("Yes, all existing schemas use camelCase.");
    expect(result).toContain("sources: src/schemas/foo.ts");
  });

  it("renders Researched Answers without sources when sources are absent", () => {
    const artifact = makeArtifact({
      type: "ResearchedAnswers",
      version: 1,
      payloadJson: {
        summary: "Partial coverage.",
        answers: [
          {
            questionId: "q1",
            question: "Q?",
            answer: "A.",
            confidence: "medium",
          },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Researched Answers");
    expect(result).toContain("[q1] (medium)");
    expect(result).not.toContain("sources:");
  });

  it("omits Researched Answers section when no ResearchedAnswers artifact present", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(result).not.toContain("## Researched Answers");
  });

  it("includes rejection context when RejectionContext artifact present", () => {
    const artifact = makeArtifact({
      type: "RejectionContext",
      version: 1,
      payloadJson: {
        planVersion: 1,
        feedback: "The plan was incomplete",
        source: "api",
        mode: "iterate",
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("Rejection Context");
    expect(result).toContain("The plan was incomplete");
  });

  it("renders execution report as structured markdown with score, checks, files", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      version: 2,
      payloadJson: {
        executionVersion: 2,
        summary: "Shipped the feature.",
        filesChanged: ["src/foo.ts", "src/bar.ts"],
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "fail", details: "1 flake" },
        },
        notes: ["Skipped boundary tests"],
        prDraftCreated: true,
        score: 0.82,
        scoreRationale: "Solid implementation; one flaky test remains.",
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Execution Report (v2)");
    expect(result).toContain("**Score:** 0.82 (82%)");
    expect(result).toContain("**Score Rationale:** Solid implementation");
    expect(result).toContain("**Summary:**");
    expect(result).toContain("Shipped the feature.");
    expect(result).toContain("**Checks:**");
    expect(result).toContain("**Lint:** pass");
    expect(result).toContain("**Tests:** fail");
    expect(result).toContain("**Files Changed (2):**");
    expect(result).toContain("`src/foo.ts`");
    expect(result).toContain("**Notes:**");
    expect(result).toContain("Skipped boundary tests");
    expect(result).toContain("**PR Draft Created:** yes");
  });

  it("truncates very long execution report summary to 4000 chars", () => {
    const longSummary = "x".repeat(10000);
    const artifact = makeArtifact({
      type: "ExecutionReport",
      version: 1,
      payloadJson: {
        executionVersion: 1,
        summary: longSummary,
        filesChanged: [],
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "pass", details: "ok" },
          tests: { status: "pass", details: "ok" },
        },
        notes: [],
        prDraftCreated: false,
        score: 0.7,
        scoreRationale: "Truncation fixture: score not the focus of this test.",
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("(truncated)");
    expect(result).toContain("x".repeat(4000));
    expect(result).not.toContain("x".repeat(4001));
  });

  it("includes plan review findings section when a PlanReview artifact is present", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      version: 1,
      payloadJson: {
        summary: "Plan looks mostly solid.",
        findings: [
          {
            id: "pf1",
            severity: "important",
            title: "Missing error handling",
            details: "No step covers malformed JSON bodies.",
          },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("Plan looks mostly solid.");
    expect(result).toContain("[important] Missing error handling");
    expect(result).toContain("No step covers malformed JSON bodies.");
  });

  it("omits the plan review findings section when no PlanReview artifact is present", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(result).not.toContain("## Plan Review Findings");
  });

  it("includes code review findings section when a Review artifact is present", () => {
    const artifact = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: {
        summary: "Implementation is solid overall.",
        findings: [
          {
            id: "f1",
            severity: "blocker",
            title: "Null body not handled",
            details: "req.body can be undefined when content-type is missing.",
          },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Code Review Findings");
    expect(result).toContain("Implementation is solid overall.");
    expect(result).toContain("[blocker] Null body not handled");
    expect(result).toContain("req.body can be undefined when content-type is missing.");
  });

  it("omits the code review findings section when no Review artifact is present", () => {
    const result = buildChatSystemPrompt(makeRun(), []);
    expect(result).not.toContain("## Code Review Findings");
  });

  it("uses the Plan artifact with the highest version when multiple exist", () => {
    const planV1 = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: { summary: "Old summary" },
    });
    const planV2 = makeArtifact({
      type: "Plan",
      version: 2,
      payloadJson: { summary: "New summary" },
    });
    const result = buildChatSystemPrompt(makeRun(), [planV1, planV2]);
    expect(result).toContain("New summary");
    expect(result).not.toContain("Old summary");
  });

  it("keeps the earlier artifact when it already has the highest version (reduce 'best' branch)", () => {
    const planV2 = makeArtifact({ type: "Plan", version: 2, payloadJson: { summary: "Newest" } });
    const planV1 = makeArtifact({ type: "Plan", version: 1, payloadJson: { summary: "Older" } });
    const result = buildChatSystemPrompt(makeRun(), [planV2, planV1]);
    expect(result).toContain("Newest");
    expect(result).not.toContain("Older");
  });

  it("falls back to empty strings for missing step/risk/assumption fields in the Plan section", () => {
    const plan = makeArtifact({
      type: "Plan",
      payloadJson: {
        steps: [{}],
        risks: [{ unexpected: "shape" }],
        assumptions: [{ unexpected: "shape" }],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [plan]);
    expect(result).toContain('- **** :');
    expect(result).toContain(JSON.stringify({ unexpected: "shape" }));
  });

  it("falls back to empty strings for missing questionId/answer in the Human Answers section", () => {
    const answers = makeArtifact({
      type: "HumanAnswers",
      payloadJson: { answers: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [answers]);
    expect(result).toContain("## Human Answers");
    expect(result).toContain("- **[]:** ");
  });

  it("includes a sources suffix and summary line when the Researched Answers payload provides them", () => {
    const researched = makeArtifact({
      type: "ResearchedAnswers",
      payloadJson: {
        summary: "Overall research summary",
        answers: [
          {
            questionId: "q1",
            answer: "The answer",
            confidence: "high",
            sources: ["https://example.com/a", "https://example.com/b"],
          },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [researched]);
    expect(result).toContain("**Summary:** Overall research summary");
    expect(result).toContain("_(sources: https://example.com/a, https://example.com/b)_");
  });

  it("omits the sources suffix and summary line when the Researched Answers payload lacks them", () => {
    const researched = makeArtifact({
      type: "ResearchedAnswers",
      payloadJson: {
        answers: [{}],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [researched]);
    expect(result).toContain("## Researched Answers");
    expect(result).not.toContain("_(sources:");
    expect(result).toContain("- **[] ():** ");
  });

  it("falls back to empty strings for missing finding fields in Plan Review and Code Review sections", () => {
    const planReview = makeArtifact({
      type: "PlanReview",
      payloadJson: { findings: [{}] },
    });
    const review = makeArtifact({
      type: "Review",
      payloadJson: { findings: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [planReview, review]);
    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("## Code Review Findings");
    expect(result).toContain("- **[] ** (): ");
  });

  it("falls back to '?' for missing check status and omits the details suffix when absent, for every check type", () => {
    const execReport = makeArtifact({
      type: "ExecutionReport",
      version: 7,
      payloadJson: {
        checks: { lint: {}, typecheck: {}, tests: {} },
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [execReport]);
    expect(result).toContain("- **Lint:** ?");
    expect(result).toContain("- **Typecheck:** ?");
    expect(result).toContain("- **Tests:** ?");
    expect(result).not.toContain(" — ");
  });

  it("appends a details suffix for checks that provide details", () => {
    const execReport = makeArtifact({
      type: "ExecutionReport",
      payloadJson: {
        checks: { lint: { status: "fail", details: "2 errors" } },
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [execReport]);
    expect(result).toContain("- **Lint:** fail — 2 errors");
  });

  it("falls back to the artifact's own version when executionVersion is absent", () => {
    const execReport = makeArtifact({
      type: "ExecutionReport",
      version: 9,
      payloadJson: { score: 0.5 },
    });
    const result = buildChatSystemPrompt(makeRun(), [execReport]);
    expect(result).toContain("## Execution Report (v9)");
  });

  it("uses the payload's own executionVersion over the artifact version when present", () => {
    const execReport = makeArtifact({
      type: "ExecutionReport",
      version: 9,
      payloadJson: { score: 0.5, executionVersion: 3 },
    });
    const result = buildChatSystemPrompt(makeRun(), [execReport]);
    expect(result).toContain("## Execution Report (v3)");
  });

  it("JSON-stringifies non-string filesChanged and notes entries in the Execution Report", () => {
    const execReport = makeArtifact({
      type: "ExecutionReport",
      payloadJson: {
        filesChanged: [{ path: "src/a.ts" }],
        notes: [{ note: "structured" }],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [execReport]);
    expect(result).toContain(JSON.stringify({ path: "src/a.ts" }));
    expect(result).toContain(JSON.stringify({ note: "structured" }));
  });

  it("falls back to empty strings/'?' for missing fields in each Rejection Context artifact", () => {
    const rejection = makeArtifact({
      type: "RejectionContext",
      payloadJson: {},
    });
    const result = buildChatSystemPrompt(makeRun(), [rejection]);
    expect(result).toContain("## Rejection Context(s)");
    expect(result).toContain("- **Plan v?** (, ): ");
  });

  it("renders every provided field in a Rejection Context artifact", () => {
    const rejection = makeArtifact({
      type: "RejectionContext",
      payloadJson: { planVersion: 2, source: "operator", mode: "manual", feedback: "needs rework" },
    });
    const result = buildChatSystemPrompt(makeRun(), [rejection]);
    expect(result).toContain("- **Plan v2** (operator, manual): needs rework");
  });
});
