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
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: "ai/issue-1",
    prNumber: 7,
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

describe("GitHubSyncService.syncState", () => {
  it("does nothing when the run has no PR number", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.syncState(makeRun({ prNumber: null }));

    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when state is ReadyForHumanReview", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 7 }));

    expect(client.markPRReady).toHaveBeenCalledWith("org/repo", 7);
    expect(client.commentOnPR).toHaveBeenCalledWith(
      "org/repo",
      7,
      "All AI checks passed. Ready for human review.",
    );
  });

  it("does not mark ready for any other state", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.syncState(makeRun({ state: RunState.Implementing, prNumber: 7 }));

    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  function makeFinding(overrides: Partial<Finding> = {}): Finding {
    return {
      id: "f1",
      severity: "important",
      type: "bug",
      file: "src/a.ts",
      title: "Issue",
      details: "Details here",
      ...overrides,
    };
  }

  it("posts each finding as an inline comment and maps ids by finding id", async () => {
    const client = makeGithubClient();
    client.createPRReviewComment
      .mockResolvedValueOnce(101)
      .mockResolvedValueOnce(102);
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    const map = await service.postReviewFindings(
      "org/repo",
      7,
      [makeFinding({ id: "f1" }), makeFinding({ id: "f2" })],
      "changes_requested",
    );

    expect(map.get("f1")).toBe(101);
    expect(map.get("f2")).toBe(102);
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      7,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });

  it("skips mapping a finding whose comment id is falsy (0)", async () => {
    const client = makeGithubClient();
    client.createPRReviewComment.mockResolvedValueOnce(0);
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    const map = await service.postReviewFindings("org/repo", 7, [makeFinding()], "approved");

    expect(map.size).toBe(0);
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      7,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 1,
      summary: "Did the thing",
      filesChanged: [],
      checks: {
        lint: { status: "pass", details: "clean" },
        typecheck: { status: "fail", details: "2 errors" },
        tests: { status: "skip", details: "not run" },
      },
      notes: [],
      prDraftCreated: true,
      score: 0.8,
      scoreRationale: "mostly good",
      ...overrides,
    };
  }

  it("includes a flat file list when files changed is within the collapse threshold", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "org/repo",
      7,
      makeReport({ filesChanged: ["a.ts", "b.ts"] }),
    );

    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Files changed (2)");
    expect(body).not.toContain("<details>");
    expect(body).toContain("Score: 80%");
  });

  it("collapses the file list into a <details> block above the threshold", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);
    const files = Array.from({ length: 9 }, (_, i) => `file-${String(i)}.ts`);

    await service.postExecutionReportUpdate("org/repo", 7, makeReport({ filesChanged: files }));

    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files and notes sections when both are empty", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.postExecutionReportUpdate("org/repo", 7, makeReport());

    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });

  it("includes a notes section when notes are present", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.postExecutionReportUpdate(
      "org/repo",
      7,
      makeReport({ notes: ["watch out for X"] }),
    );

    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("### Notes");
    expect(body).toContain("watch out for X");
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

  it("replies to the mapped GitHub comment for each resolution with a matching comment id", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      7,
      [makeResolution({ findingId: "f1", status: "accepted" })],
      { f1: 101 },
    );

    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      7,
      101,
      expect.stringContaining("accepted"),
    );
    expect(client.commentOnPR).toHaveBeenCalledWith(
      "org/repo",
      7,
      expect.stringContaining("AI Remediation Summary"),
    );
  });

  it("does not reply when a resolution has no mapped comment id", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      7,
      [makeResolution({ findingId: "unmapped" })],
      {},
    );

    expect(client.replyToReviewComment).not.toHaveBeenCalled();
    expect(client.commentOnPR).toHaveBeenCalledTimes(1);
  });

  it("falls back to a question-mark icon for an unrecognized status", async () => {
    const client = makeGithubClient();
    const service = new GitHubSyncService(client as never, makeLogger() as never);

    await service.postRemediationResolutions(
      "org/repo",
      7,
      [makeResolution({ status: "partially_addressed" })],
      { f1: 101 },
    );

    const replyBody = client.replyToReviewComment.mock.calls[0][3] as string;
    expect(replyBody).toContain("partially addressed");
  });
});
