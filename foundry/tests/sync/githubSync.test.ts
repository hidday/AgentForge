import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "acme/repo",
    branchName: null,
    prNumber: 42,
    state: RunState.Implementing,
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

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("GitHubSyncService.syncState", () => {
  it("does nothing when the run has no PR number", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
  });

  it("does nothing for a PR'd run not in ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.Implementing }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 }));

    expect(githubClient.markPRReady).toHaveBeenCalledWith("acme/repo", 42);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "acme/repo",
      42,
      expect.stringContaining("Ready for human review"),
    );
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  it("posts each finding as an inline comment, maps only those that got a comment id, and submits an APPROVE review", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment
      .mockResolvedValueOnce(111)
      .mockResolvedValueOnce(0); // 0 = skipped (no comment id to map)
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const findings: Finding[] = [
      {
        id: "f1",
        severity: "important",
        type: "bug",
        file: "src/a.ts",
        lineHint: 10,
        title: "Bug",
        details: "details",
      },
      {
        id: "f2",
        severity: "nit",
        type: "style",
        file: "src/b.ts",
        title: "Style nit",
        details: "details",
      },
    ];

    const commentMap = await service.postReviewFindings("acme/repo", 42, findings, "approved");

    expect(commentMap).toEqual(new Map([["f1", 111]]));
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      42,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits a REQUEST_CHANGES review for a non-approved verdict", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValue(222);
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postReviewFindings(
      "acme/repo",
      42,
      [{ id: "f1", severity: "important", type: "bug", file: "a.ts", title: "t", details: "d" }],
      "changes_requested",
    );

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      42,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 1,
      summary: "Summary",
      scoreRationale: "Rationale",
      score: 0.8,
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "pass", details: "ok" },
        tests: { status: "fail", details: "1 failing" },
      },
      filesChanged: [],
      notes: [],
      prDraftCreated: true,
      ...overrides,
    };
  }

  it("renders a collapsed file list for small changesets and includes all checks", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      42,
      makeReport({ filesChanged: ["src/a.ts", "src/b.ts"] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Score: 80%");
    expect(body).toContain("Files changed (2)");
    expect(body).not.toContain("<details>");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Tests**");
  });

  it("collapses the file list behind <details> when there are more than 8 files", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const files = Array.from({ length: 9 }, (_, i) => `src/file${String(i)}.ts`);

    await service.postExecutionReportUpdate("acme/repo", 42, makeReport({ filesChanged: files }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files and notes sections entirely when empty", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      42,
      makeReport({ filesChanged: [], notes: [] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });

  it("includes a Notes section when notes are present", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "acme/repo",
      42,
      makeReport({ notes: ["Added a migration"] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("### Notes");
    expect(body).toContain("Added a migration");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
    return {
      findingId: "f1",
      status: "accepted",
      action: "Fixed it",
      rationale: "Was a real bug",
      ...overrides,
    };
  }

  it("replies to the GitHub comment for resolutions with a mapped comment id", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "acme/repo",
      42,
      [makeResolution({ findingId: "f1", status: "accepted" })],
      { f1: 111 },
    );

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      42,
      111,
      expect.stringContaining("accepted"),
    );
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "acme/repo",
      42,
      expect.stringContaining("AI Remediation Summary"),
    );
  });

  it("skips replying when a resolution has no mapped comment id, but still posts the summary", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "acme/repo",
      42,
      [makeResolution({ findingId: "unmapped", status: "rejected" })],
      {},
    );

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).toHaveBeenCalledTimes(1);
  });

  it("falls back to a question-mark icon for an unrecognized status", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "acme/repo",
      42,
      [makeResolution({ findingId: "f1", status: "weird_status" as ResolutionItem["status"] })],
      { f1: 111 },
    );

    const replyBody = githubClient.replyToReviewComment.mock.calls[0][3] as string;
    expect(replyBody).toContain(":grey_question:");
  });
});
