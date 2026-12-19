import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: 42,
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeGithubClient() {
  return {
    verifyRepoAccess: vi.fn(),
    getDefaultBranch: vi.fn(),
    createBranch: vi.fn(),
    createDraftPR: vi.fn(),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    getPRDiff: vi.fn(),
    markPRReady: vi.fn().mockResolvedValue(undefined),
    listPRComments: vi.fn(),
    createPRReviewComment: vi.fn(),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "important",
    type: "bug",
    file: "src/a.ts",
    title: "Issue",
    details: "Detail text",
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Summary text",
    filesChanged: [],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "clean" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks solid",
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  it("is a no-op when the run has no PR number", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ prNumber: null }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 }));

    expect(githubClient.markPRReady).toHaveBeenCalledWith("org/repo", 42);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "org/repo",
      42,
      "All AI checks passed. Ready for human review.",
    );
  });

  it("does nothing for other states even when a PR exists", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.Implementing, prNumber: 42 }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  it("posts inline comments and maps findings to their comment ids", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValue(501);
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const commentMap = await service.postReviewFindings(
      "org/repo",
      1,
      [makeFinding({ id: "f1" })],
      "approved",
    );

    expect(commentMap.get("f1")).toBe(501);
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      1,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("does not map a finding whose review comment was skipped (id 0)", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValue(0);
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const commentMap = await service.postReviewFindings(
      "org/repo",
      1,
      [makeFinding({ id: "f1" })],
      "changes_requested",
    );

    expect(commentMap.has("f1")).toBe(false);
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      1,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  it("renders a non-collapsed files section for a small changeset", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "org/repo",
      1,
      makeExecutionReport({ filesChanged: ["src/a.ts"], notes: ["A note"] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).toContain("Files changed (1)");
    expect(body).not.toContain("<details>");
    expect(body).toContain("### Notes");
    expect(body).toContain("Score: 90%");
  });

  it("collapses the files section when more than the threshold changed", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const files = Array.from({ length: 9 }, (_, i) => `src/file${String(i)}.ts`);

    await service.postExecutionReportUpdate("org/repo", 1, makeExecutionReport({ filesChanged: files }));

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files and notes sections when both are empty", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "org/repo",
      1,
      makeExecutionReport({ filesChanged: [], notes: [] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });

  it("renders each check status icon (pass/fail/skip)", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "org/repo",
      1,
      makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "ok" },
          typecheck: { status: "fail", details: "type error" },
          tests: { status: "skip", details: "skipped" },
        },
      }),
    );

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Typecheck**");
    expect(body).toContain(":heavy_minus_sign: **Tests**");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
    return {
      findingId: "f1",
      status: "accepted",
      action: "Fixed the bug",
      rationale: "It was a real issue",
      ...overrides,
    };
  }

  it("replies to the mapped GitHub comment and posts a summary table", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      1,
      [makeResolution({ findingId: "f1", status: "accepted" })],
      { f1: 501 },
    );

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      1,
      501,
      expect.stringContaining("accepted"),
    );
    const summary = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(summary).toContain("AI Remediation Summary");
    expect(summary).toContain("f1");
  });

  it("does not reply when the resolution has no mapped GitHub comment id", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      1,
      [makeResolution({ findingId: "unmapped" })],
      {},
    );

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).toHaveBeenCalled();
  });

  it("falls back to a question-mark icon for an unrecognized status", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      1,
      [makeResolution({ findingId: "f1", status: "something_else" as ResolutionItem["status"] })],
      { f1: 501 },
    );

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      1,
      501,
      expect.stringContaining(":grey_question:"),
    );
  });

  it("renders each resolution status (accepted/rejected/partially_addressed)", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      1,
      [
        makeResolution({ findingId: "f1", status: "accepted" }),
        makeResolution({ findingId: "f2", status: "rejected" }),
        makeResolution({ findingId: "f3", status: "partially_addressed" }),
      ],
      {},
    );

    const summary = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(summary).toContain(":white_check_mark:");
    expect(summary).toContain(":no_entry_sign:");
    expect(summary).toContain(":warning:");
  });
});
