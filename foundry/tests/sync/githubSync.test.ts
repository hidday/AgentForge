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
    repo: "test-repo",
    branchName: "ai/run-1",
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
  };
}

function makeGithubClient() {
  return {
    markPRReady: vi.fn().mockResolvedValue(undefined),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    createPRReviewComment: vi.fn().mockResolvedValue(101),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("GitHubSyncService.syncState", () => {
  it("does nothing when the run has no prNumber", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());
    await svc.syncState(makeRun({ prNumber: null }));
    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });

  it("does nothing when state is not ReadyForHumanReview, even with a prNumber", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());
    await svc.syncState(makeRun({ state: RunState.Executing }));
    expect(githubClient.markPRReady).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when state is ReadyForHumanReview with a prNumber", async () => {
    const githubClient = makeGithubClient();
    const logger = makeLogger();
    const svc = new GitHubSyncService(githubClient as never, logger);
    await svc.syncState(makeRun());

    expect(githubClient.markPRReady).toHaveBeenCalledWith("test-repo", 42);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "test-repo",
      42,
      "All AI checks passed. Ready for human review.",
    );
    expect(logger.debug).toHaveBeenCalledWith(
      { repo: "test-repo", prNumber: 42 },
      "Marked PR ready for review",
    );
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  function makeFinding(overrides: Partial<Finding> = {}): Finding {
    return {
      id: "f1",
      severity: "blocker",
      type: "security",
      title: "SQL injection risk",
      details: "User input is concatenated into a query.",
      file: "src/db.ts",
      lineHint: 10,
      ...overrides,
    };
  }

  it("creates an inline comment per finding, maps ids to comment ids, and submits APPROVE for an approved verdict", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());

    const findings = [makeFinding({ id: "f1" }), makeFinding({ id: "f2", severity: "nit" })];
    githubClient.createPRReviewComment
      .mockResolvedValueOnce(201)
      .mockResolvedValueOnce(202);

    const map = await svc.postReviewFindings("test-repo", 42, findings, "approved");

    expect(githubClient.createPRReviewComment).toHaveBeenCalledTimes(2);
    expect(githubClient.createPRReviewComment).toHaveBeenNthCalledWith(
      1,
      "test-repo",
      42,
      expect.stringContaining("[BLOCKER]"),
      "src/db.ts",
      10,
    );
    expect(map.get("f1")).toBe(201);
    expect(map.get("f2")).toBe(202);

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits REQUEST_CHANGES for a non-approved verdict and omits ids whose comment creation returns falsy", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());

    githubClient.createPRReviewComment.mockResolvedValueOnce(0);

    const map = await svc.postReviewFindings(
      "test-repo",
      42,
      [makeFinding({ id: "f1" })],
      "changes_requested",
    );

    expect(map.has("f1")).toBe(false);
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "test-repo",
      42,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });

  it("handles an empty findings array without creating any comments", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());
    const map = await svc.postReviewFindings("test-repo", 42, [], "approved");
    expect(githubClient.createPRReviewComment).not.toHaveBeenCalled();
    expect(map.size).toBe(0);
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 2,
      score: 0.875,
      scoreRationale: "All checks passed with minor notes.",
      summary: "Implemented the auth middleware.",
      checks: {
        lint: { status: "pass", details: "0 problems" },
        typecheck: { status: "fail", details: "2 errors" },
        tests: { status: "skip", details: "not run" },
      },
      filesChanged: [],
      notes: [],
      ...overrides,
    } as ExecutionReport;
  }

  it("renders a compact file list and posts a comment when files are at or below the collapse threshold", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());

    await svc.postExecutionReportUpdate(
      "test-repo",
      42,
      makeReport({ filesChanged: ["a.ts", "b.ts"], notes: ["Note one"] }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Score: 88%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Typecheck**");
    expect(body).toContain(":heavy_minus_sign: **Tests**");
    expect(body).toContain("Files changed (2)");
    expect(body).not.toContain("<details>");
    expect(body).toContain("Note one");
  });

  it("collapses the file list into a <details> block above the threshold", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());
    const files = Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`);

    await svc.postExecutionReportUpdate("test-repo", 42, makeReport({ filesChanged: files }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain(`Files changed (${String(files.length)})`);
  });

  it("omits the files and notes sections entirely when both are empty", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());
    await svc.postExecutionReportUpdate("test-repo", 42, makeReport());
    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
    return {
      findingId: "f1",
      status: "accepted",
      action: "Added parameterized query",
      rationale: "Prevents SQL injection",
      ...overrides,
    } as ResolutionItem;
  }

  it("replies to the mapped review comment and posts a markdown summary table", async () => {
    const githubClient = makeGithubClient();
    const logger = makeLogger();
    const svc = new GitHubSyncService(githubClient as never, logger);

    await svc.postRemediationResolutions(
      "test-repo",
      42,
      [makeResolution({ findingId: "f1", status: "partially_addressed" })],
      { f1: 201 },
    );

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "test-repo",
      42,
      201,
      expect.stringContaining(":warning:"),
    );
    const summary = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain("AI Remediation Summary");
    expect(summary).toContain("partially addressed");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ resolutionCount: 1, repliedTo: 1 }),
      "Posted remediation resolutions to PR",
    );
  });

  it("skips the reply when a resolution has no mapped comment id, and uses the fallback icon for an unknown status", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());

    await svc.postRemediationResolutions(
      "test-repo",
      42,
      [makeResolution({ findingId: "f2", status: "unknown_status" as unknown as ResolutionItem["status"] })],
      {},
    );

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
    const summary = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain(":grey_question:");
  });

  it("rejects when a resolution status is rejected, rendering the no-entry icon", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());

    await svc.postRemediationResolutions(
      "test-repo",
      42,
      [makeResolution({ findingId: "f3", status: "rejected" })],
      { f3: 55 },
    );

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "test-repo",
      42,
      55,
      expect.stringContaining(":no_entry_sign:"),
    );
  });
});
