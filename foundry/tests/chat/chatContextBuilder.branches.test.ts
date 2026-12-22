import { describe, it, expect } from "vitest";
import { buildChatSystemPrompt } from "../../src/chat/chatContextBuilder.js";
import type { Run, Artifact } from "../../src/domain/types.js";

// This file targets the "missing optional field" (?? fallback) side of
// buildChatSystemPrompt's branches, which the happy-path tests in
// chatContextBuilder.test.ts / .extra.test.ts never exercise because they
// always pass fully-populated objects.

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
  } as Run;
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

describe("buildChatSystemPrompt - run metadata fallbacks", () => {
  it("renders (none) for a null branchName and a null prNumber", () => {
    const result = buildChatSystemPrompt(makeRun({ branchName: null, prNumber: null }), []);
    expect(result).toContain("**Branch:** (none)");
    expect(result).toContain("**PR Number:** (none)");
  });

  it("renders a PR number of 0 (falsy but not null) as the string, not (none)", () => {
    const result = buildChatSystemPrompt(makeRun({ prNumber: 0 }), []);
    expect(result).toContain("**PR Number:** 0");
  });
});

describe("buildChatSystemPrompt - Linear issue section truthiness combinations", () => {
  it("includes the section when only the identifier is present", () => {
    const run = makeRun({ linearIssueTitle: null, linearIssueIdentifier: "ENG-1", linearIssueDescription: null });
    const result = buildChatSystemPrompt(run, []);
    expect(result).toContain("## Linear Issue");
    expect(result).toContain("**Identifier:** ENG-1");
    expect(result).not.toContain("**Title:**");
    expect(result).not.toContain("**Description:**");
  });

  it("includes the section when only the description is present", () => {
    const run = makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueDescription: "desc only" });
    const result = buildChatSystemPrompt(run, []);
    expect(result).toContain("## Linear Issue");
    expect(result).toContain("**Description:**\ndesc only");
  });

  it("omits the section entirely when title, identifier and description are all absent", () => {
    const run = makeRun({ linearIssueTitle: null, linearIssueIdentifier: null, linearIssueDescription: null });
    const result = buildChatSystemPrompt(run, []);
    expect(result).not.toContain("## Linear Issue");
  });
});

describe("buildChatSystemPrompt - Plan section field fallbacks", () => {
  it("falls back to empty strings for a step missing id/title/description", () => {
    const artifact = makeArtifact({
      type: "Plan",
      payloadJson: { steps: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("  - **** : ");
  });

  it("JSON-stringifies non-string risk and assumption entries", () => {
    const artifact = makeArtifact({
      type: "Plan",
      payloadJson: {
        risks: [{ level: "high" }],
        assumptions: [{ holds: true }],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain(JSON.stringify({ level: "high" }));
    expect(result).toContain(JSON.stringify({ holds: true }));
  });
});

describe("buildChatSystemPrompt - Human Answers field fallbacks", () => {
  it("falls back to empty strings when questionId/answer are missing", () => {
    const artifact = makeArtifact({
      type: "HumanAnswers",
      payloadJson: { answers: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Human Answers");
    expect(result).toContain("**[]:** ");
  });
});

describe("buildChatSystemPrompt - Researched Answers field fallbacks", () => {
  it("falls back to empty strings for questionId/confidence/answer and omits the summary line when absent", () => {
    const artifact = makeArtifact({
      type: "ResearchedAnswers",
      payloadJson: { answers: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Researched Answers");
    expect(result).toContain("**[] ():** ");
    expect(result).not.toMatch(/## Researched Answers[^\n]*\n\*\*Summary:\*\*/);
  });
});

describe("buildChatSystemPrompt - Plan Review / Code Review finding fallbacks", () => {
  it("falls back to empty strings for a PlanReview finding missing all fields", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      payloadJson: { findings: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("**[] ** (): ");
  });

  it("falls back to empty strings for a Review finding missing all fields", () => {
    const artifact = makeArtifact({
      type: "Review",
      payloadJson: { findings: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Code Review Findings");
    expect(result).toContain("**[] ** (): ");
  });
});

describe("buildChatSystemPrompt - Execution Report field fallbacks", () => {
  it("uses the artifact version when executionVersion is absent from the payload", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      version: 7,
      payloadJson: { summary: "done" },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Execution Report (v7)");
  });

  it("falls back to '?' status and omits the details dash for a check with no status/details", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      payloadJson: { checks: { lint: {} } },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("**Lint:** ?");
    expect(result).not.toContain("**Lint:** ? —");
  });

  it("includes a status with details appended for a fully-populated check", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      payloadJson: { checks: { typecheck: { status: "failed", details: "2 errors" } } },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("**Typecheck:** failed — 2 errors");
  });

  it("JSON-stringifies non-string filesChanged and notes entries", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      payloadJson: {
        filesChanged: [{ path: "a.ts" }],
        notes: [{ note: "watch out" }],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain(JSON.stringify({ path: "a.ts" }));
    expect(result).toContain(JSON.stringify({ note: "watch out" }));
  });
});

describe("buildChatSystemPrompt - Rejection Context field fallbacks", () => {
  it("falls back to '?' planVersion and empty strings for source/mode/feedback when absent", () => {
    const artifact = makeArtifact({ type: "RejectionContext", payloadJson: {} });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Rejection Context(s)");
    expect(result).toContain("**Plan v?** (, ): ");
  });
});

describe("buildChatSystemPrompt - findLatest reduce order-independence", () => {
  it("picks the highest-version artifact even when a later array entry has a lower version", () => {
    const high = makeArtifact({ type: "Plan", version: 5, payloadJson: { summary: "high version" } });
    const low = makeArtifact({ type: "Plan", version: 1, payloadJson: { summary: "low version" } });
    // `high` appears first so the reduce's "cur.version > best.version" comparison
    // is false on the second pass, exercising the "keep best" branch.
    const result = buildChatSystemPrompt(makeRun(), [high, low]);
    expect(result).toContain("## Current Plan (v5)");
    expect(result).toContain("high version");
    expect(result).not.toContain("low version");
  });
});
