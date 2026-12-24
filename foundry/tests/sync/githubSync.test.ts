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
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeGithubClient() {
  return {
    markPRReady: vi.fn().mockResolvedValue(undefined),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    createPRReviewComment: vi.fn().mockResolvedValue(1),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return { id: "f1", severity: "blocker", type: "bug", file: "a.ts", title: "t", details: "d", ...overrides };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "done",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "42 passed" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.85,
    scoreRationale: "solid",
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 }));

    expect(githubClient.markPRReady).toHaveBeenCalledWith("org/repo", 42);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "org/repo",
      42,
      "All AI checks passed. Ready for human review.",
    );
  });

  it("does nothing when the run has no PR number yet", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: null }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
  });

  it("does nothing for states other than ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.Implementing, prNumber: 42 }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  it("posts each finding as a review comment and maps finding id to GitHub comment id", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValueOnce(100).mockResolvedValueOnce(101);
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const map = await svc.postReviewFindings(
      "org/repo",
      42,
      [makeFinding({ id: "f1" }), makeFinding({ id: "f2" })],
      "changes_requested",
    );

    expect(map.get("f1")).toBe(100);
    expect(map.get("f2")).toBe(101);
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      42,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });

  it("does not map a finding whose review comment could not be created (commentId 0)", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValue(0);
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const map = await svc.postReviewFindings("org/repo", 42, [makeFinding()], "approved");

    expect(map.size).toBe(0);
  });

  it("submits an APPROVE review event when the verdict is approved", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postReviewFindings("org/repo", 42, [], "approved");

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      42,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  it("renders a short file list inline when at or below the collapse threshold", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ filesChanged: ["a.ts", "b.ts"] }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Files changed (2)");
    expect(body).not.toContain("<details>");
  });

  it("collapses the file list into a <details> block above the threshold", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const files = Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`);

    await svc.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ filesChanged: files }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files section entirely when no files changed", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ filesChanged: [] }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("Files changed");
  });

  it("includes a Notes section only when notes are present", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ notes: ["Fixed the bug"] }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("### Notes");
    expect(body).toContain("Fixed the bug");
  });

  it("renders a check icon per status (pass/fail/skip)", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postExecutionReportUpdate(
      "org/repo",
      42,
      makeExecutionReport({
        checks: {
          lint: { status: "pass", details: "" },
          typecheck: { status: "fail", details: "type error" },
          tests: { status: "skip", details: "" },
        },
      }),
    );

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain(":white_check_mark:");
    expect(body).toContain(":x:");
    expect(body).toContain(":heavy_minus_sign:");
  });

  it("renders the score as a whole-number percentage", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ score: 0.853 }));

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Score: 85%");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  it("replies to each resolved finding that has a mapped GitHub comment id", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const resolutions: ResolutionItem[] = [
      { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "was a real bug" },
      { findingId: "f2", status: "rejected", action: "No change", rationale: "out of scope" },
    ];

    await svc.postRemediationResolutions("org/repo", 42, resolutions, { f1: 100, f2: 101 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      42,
      100,
      expect.stringContaining("accepted"),
    );
    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      42,
      101,
      expect.stringContaining("rejected"),
    );
  });

  it("skips replying for a resolution with no mapped GitHub comment id, but still includes it in the summary table", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const resolutions: ResolutionItem[] = [
      { findingId: "unmapped", status: "partially_addressed", action: "Partial fix", rationale: "time boxed" },
    ];

    await svc.postRemediationResolutions("org/repo", 42, resolutions, {});

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
    const summaryBody = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summaryBody).toContain("unmapped");
    expect(summaryBody).toContain("partially addressed");
  });

  it("falls back to a question-mark icon for an unrecognized status", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const resolutions = [
      { findingId: "f1", status: "weird_status", action: "a", rationale: "r" },
    ] as unknown as ResolutionItem[];

    await svc.postRemediationResolutions("org/repo", 42, resolutions, { f1: 100 });

    const summaryBody = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(summaryBody).toContain(":grey_question:");
  });
});
