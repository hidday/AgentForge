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

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: null,
    repo: "acme/repo",
    branchName: "ai/lin-1",
    prNumber: 42,
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Run;
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "important",
    type: "bug",
    file: "src/foo.ts",
    lineHint: 10,
    title: "Missing check",
    details: "Could throw",
    ...overrides,
  } as Finding;
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 2,
    summary: "Fixed issues.",
    filesChanged: ["src/foo.ts"],
    checks: {
      lint: { status: "pass", details: "ok" },
      typecheck: { status: "pass", details: "ok" },
      tests: { status: "pass", details: "ok" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Good",
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  it("does nothing when the run has no PR number", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when the run is ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const logger = makeLogger();
    const service = new GitHubSyncService(githubClient as never, logger as never);

    await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 }));

    expect(githubClient.markPRReady).toHaveBeenCalledWith("acme/repo", 42);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "acme/repo",
      42,
      "All AI checks passed. Ready for human review.",
    );
    expect(logger.debug).toHaveBeenCalled();
  });

  it("does nothing for a run with a PR number but a different state", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.Implementing, prNumber: 42 }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  it("posts one review comment per finding and maps finding id to comment id when non-zero", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment
      .mockResolvedValueOnce(111)
      .mockResolvedValueOnce(0); // second finding's comment creation was skipped (returns 0)
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const commentMap = await service.postReviewFindings(
      "acme/repo",
      5,
      [makeFinding({ id: "f1" }), makeFinding({ id: "f2" })],
      "changes_requested",
    );

    expect(commentMap.get("f1")).toBe(111);
    expect(commentMap.has("f2")).toBe(false);
    expect(githubClient.createPRReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      5,
      expect.stringContaining("**[IMPORTANT]** Missing check"),
      "src/foo.ts",
      10,
    );
  });

  it("submits an APPROVE review when the verdict is 'approved'", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValue(1);
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postReviewFindings("acme/repo", 5, [makeFinding()], "approved");

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      5,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits a REQUEST_CHANGES review for any non-'approved' verdict", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValue(1);
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postReviewFindings("acme/repo", 5, [makeFinding()], "changes_requested");

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      5,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });

  it("handles an empty findings array, still submitting the review", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const commentMap = await service.postReviewFindings("acme/repo", 5, [], "approved");

    expect(commentMap.size).toBe(0);
    expect(githubClient.createPRReviewComment).not.toHaveBeenCalled();
    expect(githubClient.submitPRReview).toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  it("renders check icons, score percentage, and an empty files/notes section when both are empty", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      5,
      makeExecutionReport({ filesChanged: [], notes: [], score: 0.5 }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Score: 50%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });

  it("lists files inline (not collapsed) when 8 or fewer files changed", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      5,
      makeExecutionReport({ filesChanged: ["a.ts", "b.ts"] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("### Files changed (2)");
    expect(body).not.toContain("<details>");
  });

  it("collapses the files list behind <details> when more than 8 files changed", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const files = Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`);

    await service.postExecutionReportUpdate("acme/repo", 5, makeExecutionReport({ filesChanged: files }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("includes a Notes section when notes are present", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      5,
      makeExecutionReport({ notes: ["Note one", "Note two"] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("### Notes");
    expect(body).toContain("- Note one");
    expect(body).toContain("- Note two");
  });

  it("renders a fail icon for failing checks and a skip icon for skipped checks", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      5,
      makeExecutionReport({
        checks: {
          lint: { status: "fail", details: "2 errors" },
          typecheck: { status: "skip", details: "not run" },
          tests: { status: "pass", details: "ok" },
        },
      }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain(":x: **Lint**");
    expect(body).toContain(":heavy_minus_sign: **Typecheck**");
    expect(body).toContain(":white_check_mark: **Tests**");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  it("replies to mapped comments and posts a summary table", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const resolutions: ResolutionItem[] = [
      { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "Was a real bug" },
      { findingId: "f2", status: "rejected", action: "No change", rationale: "Not applicable" },
      {
        findingId: "f3",
        status: "partially_addressed",
        action: "Partial fix",
        rationale: "Time constraints",
      },
    ];

    await service.postRemediationResolutions("acme/repo", 5, resolutions, { f1: 111, f2: 222 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledTimes(2);
    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      5,
      111,
      expect.stringContaining("accepted"),
    );
    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      5,
      222,
      expect.stringContaining("rejected"),
    );
    const summary = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain("## AI Remediation Summary");
    expect(summary).toContain("f1");
    expect(summary).toContain("f3");
  });

  it("skips replying for a resolution with no mapped GitHub comment id", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const resolutions: ResolutionItem[] = [
      { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "Real bug" },
    ];

    await service.postRemediationResolutions("acme/repo", 5, resolutions, {});

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).toHaveBeenCalled();
  });

  it("falls back to a question-mark icon for an unrecognized resolution status", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const resolutions = [
      {
        findingId: "f1",
        status: "unknown_status" as unknown as ResolutionItem["status"],
        action: "Did something",
        rationale: "Reason",
      },
    ];

    await service.postRemediationResolutions("acme/repo", 5, resolutions, { f1: 111 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      5,
      111,
      expect.stringContaining(":grey_question:"),
    );
    const summary = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain(":grey_question:");
  });

  it("handles an empty resolutions array", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions("acme/repo", 5, [], {});

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
    const summary = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain("## AI Remediation Summary");
  });
});
