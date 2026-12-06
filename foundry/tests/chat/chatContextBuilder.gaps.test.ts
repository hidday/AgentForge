import { describe, it, expect } from "vitest";
import { buildChatSystemPrompt } from "../../src/chat/chatContextBuilder.js";
import type { Run } from "../../src/domain/types.js";
import type { Artifact } from "../../src/domain/types.js";

/**
 * Targets the branches and statements left uncovered by
 * tests/chat/chatContextBuilder.test.ts: Plan open questions, Plan Review
 * findings, Code Review findings, assorted `??` fallbacks, and the
 * findLatest reduce's "not the new best" branch. Does not modify the
 * existing test file.
 */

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

describe("buildChatSystemPrompt — run metadata fallbacks", () => {
  it("renders (none) for a null branchName and null prNumber", () => {
    const result = buildChatSystemPrompt(makeRun({ branchName: null, prNumber: null }), []);
    expect(result).toContain("**Branch:** (none)");
    expect(result).toContain("**PR Number:** (none)");
  });
});

describe("buildChatSystemPrompt — Linear issue section gating", () => {
  it("falls through to linearIssueDescription when title and identifier are absent", () => {
    const result = buildChatSystemPrompt(
      makeRun({
        linearIssueTitle: null,
        linearIssueIdentifier: null,
        linearIssueDescription: "Only a description is present",
      }),
      [],
    );
    expect(result).toContain("## Linear Issue");
    expect(result).toContain("Only a description is present");
    expect(result).not.toContain("**Identifier:**");
    expect(result).not.toContain("**Title:**");
  });

  it("omits the Linear Issue section entirely when all three fields are absent", () => {
    const result = buildChatSystemPrompt(
      makeRun({
        linearIssueTitle: null,
        linearIssueIdentifier: null,
        linearIssueDescription: null,
      }),
      [],
    );
    expect(result).not.toContain("## Linear Issue");
  });
});

describe("buildChatSystemPrompt — Plan section fallbacks", () => {
  it("renders open questions, falling back on default text for string and non-string items", () => {
    const artifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        summary: "Plan summary",
        openQuestions: ["Which runtime should we target?", { id: "q2", text: "object question" }],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("**Open Questions:**");
    expect(result).toContain("Which runtime should we target?");
    expect(result).toContain(JSON.stringify({ id: "q2", text: "object question" }));
  });

  it("falls back to empty strings for steps missing id, title, or description", () => {
    const artifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        steps: [{}],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("**Steps:**");
    expect(result).toContain("**** :");
  });

  it("renders non-string risks and assumptions via JSON.stringify", () => {
    const artifact = makeArtifact({
      type: "Plan",
      version: 1,
      payloadJson: {
        risks: [{ severity: "high", detail: "Migration could fail" }],
        assumptions: [{ note: "DB is already migrated" }],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("**Risks:**");
    expect(result).toContain(JSON.stringify({ severity: "high", detail: "Migration could fail" }));
    expect(result).toContain("**Assumptions:**");
    expect(result).toContain(JSON.stringify({ note: "DB is already migrated" }));
  });
});

describe("buildChatSystemPrompt — Human Answers fallbacks", () => {
  it("falls back to empty strings when questionId or answer is missing", () => {
    const artifact = makeArtifact({
      type: "HumanAnswers",
      version: 1,
      payloadJson: { answers: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Human Answers");
    expect(result).toContain("- **[]:** ");
  });
});

describe("buildChatSystemPrompt — Researched Answers fallbacks", () => {
  it("omits the summary line and falls back to empty strings for missing fields", () => {
    const artifact = makeArtifact({
      type: "ResearchedAnswers",
      version: 1,
      payloadJson: {
        answers: [{}],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Researched Answers");
    expect(result).toContain("- **[] ():** ");
    expect(result).not.toContain("**Summary:**");
  });
});

describe("buildChatSystemPrompt — Plan Review Findings", () => {
  it("renders the Plan Review section with summary and findings", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      version: 3,
      payloadJson: {
        summary: "Plan review summary",
        findings: [
          { id: "f1", severity: "high", title: "Missing validation", details: "No input checks" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("Plan review summary");
    expect(result).toContain("**[high] Missing validation** (f1): No input checks");
  });

  it("falls back to empty strings for findings missing severity, title, id, or details", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      version: 1,
      payloadJson: {
        findings: [{}],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Plan Review Findings");
    expect(result).toContain("- **[] ** (): ");
  });

  it("omits the section when summary is absent and findings is empty", () => {
    const artifact = makeArtifact({
      type: "PlanReview",
      version: 1,
      payloadJson: { findings: [] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).not.toContain("## Plan Review Findings");
  });
});

describe("buildChatSystemPrompt — Execution Report fallbacks", () => {
  it("falls back to the artifact version when executionVersion is absent", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      version: 7,
      payloadJson: {
        summary: "No explicit executionVersion",
        checks: {},
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Execution Report (v7)");
  });

  it("renders non-string filesChanged and notes entries via JSON.stringify, and missing check details", () => {
    const artifact = makeArtifact({
      type: "ExecutionReport",
      version: 1,
      payloadJson: {
        filesChanged: [{ path: "src/foo.ts", additions: 10 }],
        notes: [{ kind: "warning", text: "flaky" }],
        checks: {
          lint: undefined,
        },
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain(JSON.stringify({ path: "src/foo.ts", additions: 10 }));
    expect(result).toContain(JSON.stringify({ kind: "warning", text: "flaky" }));
    expect(result).toContain("**Lint:** ?");
  });
});

describe("buildChatSystemPrompt — Code Review Findings", () => {
  it("renders the Code Review Findings section with summary and findings", () => {
    const artifact = makeArtifact({
      type: "Review",
      version: 2,
      payloadJson: {
        summary: "Code review summary",
        findings: [
          { id: "r1", severity: "medium", title: "Unused import", details: "Remove it" },
        ],
      },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Code Review Findings");
    expect(result).toContain("Code review summary");
    expect(result).toContain("**[medium] Unused import** (r1): Remove it");
  });

  it("falls back to empty strings for findings missing severity, title, id, or details", () => {
    const artifact = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: { findings: [{}] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Code Review Findings");
    expect(result).toContain("- **[] ** (): ");
  });

  it("omits the section when summary is absent and findings is empty", () => {
    const artifact = makeArtifact({
      type: "Review",
      version: 1,
      payloadJson: { findings: [] },
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).not.toContain("## Code Review Findings");
  });
});

describe("buildChatSystemPrompt — Rejection Context fallbacks", () => {
  it("falls back to defaults when planVersion, source, mode, and feedback are absent", () => {
    const artifact = makeArtifact({
      type: "RejectionContext",
      version: 1,
      payloadJson: {},
    });
    const result = buildChatSystemPrompt(makeRun(), [artifact]);
    expect(result).toContain("## Rejection Context(s)");
    expect(result).toContain("**Plan v?** (, ): ");
  });
});

describe("buildChatSystemPrompt — findLatest", () => {
  it("keeps the current best when a later artifact has a lower version", () => {
    const planHigh = makeArtifact({ type: "Plan", version: 5, payloadJson: { summary: "Highest" } });
    const planLow = makeArtifact({ type: "Plan", version: 2, payloadJson: { summary: "Lower" } });
    const planMid = makeArtifact({ type: "Plan", version: 3, payloadJson: { summary: "Mid" } });

    const result = buildChatSystemPrompt(makeRun(), [planHigh, planLow, planMid]);

    expect(result).toContain("Highest");
    expect(result).not.toContain("Lower");
    expect(result).not.toContain("Mid");
  });
});
