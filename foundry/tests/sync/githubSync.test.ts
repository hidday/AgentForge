import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "acme/repo",
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.Implementing,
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

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature",
    filesChanged: ["src/a.ts"],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "fail", details: "1 failure" },
    },
    notes: ["Note one"],
    prDraftCreated: true,
    score: 0.75,
    scoreRationale: "Mostly good",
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
  it("does nothing when the run has no PR number", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 7 }));

    expect(githubClient.markPRReady).toHaveBeenCalledWith("acme/repo", 7);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "acme/repo",
      7,
      "All AI checks passed. Ready for human review.",
    );
  });

  it("does not mark ready for other states even with a PR number", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.AIReview, prNumber: 7 }));

    expect(githubClient.markPRReady).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  const findings: Finding[] = [
    { id: "f1", severity: "blocker", type: "bug", file: "a.ts", lineHint: 10, title: "Bug", details: "Fix it" },
    { id: "f2", severity: "nit", type: "style", file: "b.ts", title: "Style", details: "Nit" },
  ];

  it("posts one inline comment per finding and maps finding ids to comment ids", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment
      .mockResolvedValueOnce(101)
      .mockResolvedValueOnce(102);
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const map = await svc.postReviewFindings("acme/repo", 7, findings, "changes_requested");

    expect(githubClient.createPRReviewComment).toHaveBeenCalledTimes(2);
    expect(map.get("f1")).toBe(101);
    expect(map.get("f2")).toBe(102);
  });

  it("submits a REQUEST_CHANGES review when verdict is not approved", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postReviewFindings("acme/repo", 7, findings, "changes_requested");

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      7,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });

  it("submits an APPROVE review when verdict is approved", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postReviewFindings("acme/repo", 7, [], "approved");

    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      7,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("does not map a finding whose comment creation returned no id", async () => {
    const githubClient = makeGithubClient();
    githubClient.createPRReviewComment.mockResolvedValueOnce(null);
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const map = await svc.postReviewFindings("acme/repo", 7, [findings[0]!], "changes_requested");

    expect(map.size).toBe(0);
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  it("posts a comment including score, checks, and a collapsed file list when under the threshold", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("acme/repo", 7, makeExecutionReport());

    expect(githubClient.commentOnPR).toHaveBeenCalledTimes(1);
    const [, , body] = githubClient.commentOnPR.mock.calls[0]!;
    expect(body).toContain("Score: 75%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Tests**");
    expect(body).toContain("Files changed (1)");
    expect(body).not.toContain("<details>");
    expect(body).toContain("### Notes");
  });

  it("collapses a large file list behind a <details> block", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const report = makeExecutionReport({
      filesChanged: Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`),
    });

    await svc.postExecutionReportUpdate("acme/repo", 7, report);

    const [, , body] = githubClient.commentOnPR.mock.calls[0]!;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files and notes sections when they are empty", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);
    const report = makeExecutionReport({ filesChanged: [], notes: [] });

    await svc.postExecutionReportUpdate("acme/repo", 7, report);

    const [, , body] = githubClient.commentOnPR.mock.calls[0]!;
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  const resolutions: ResolutionItem[] = [
    { findingId: "f1", status: "accepted", action: "Fixed the bug", rationale: "Was a real issue" },
    { findingId: "f2", status: "rejected", action: "No change", rationale: "Not applicable" },
  ];

  it("replies to each PR comment that has a mapped GitHub comment id", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 101 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledTimes(1);
    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      7,
      101,
      expect.stringContaining("accepted"),
    );
  });

  it("does not reply for findings without a mapped comment id", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postRemediationResolutions("acme/repo", 7, resolutions, {});

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
  });

  it("posts a single summary comment listing every resolution", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger() as never);

    await svc.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 101 });

    const summaryCall = githubClient.commentOnPR.mock.calls.find((call: unknown[]) =>
      (call[2] as string).includes("AI Remediation Summary"),
    );
    expect(summaryCall).toBeDefined();
    expect(summaryCall![2]).toContain("f1");
    expect(summaryCall![2]).toContain("f2");
  });
});
