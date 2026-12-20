import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeGitHubClient() {
  return {
    markPRReady: vi.fn().mockResolvedValue(undefined),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    createPRReviewComment: vi.fn().mockResolvedValue(1),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
  };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "lin-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: null,
    prNumber: 10,
    state: RunState.Implementing,
    planVersion: 0,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/work",
    latestArtifactVersion: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  it("does nothing when the run has no PR yet", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

    expect(client.markPRReady).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when the state is ReadyForHumanReview", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.ReadyForHumanReview }));

    expect(client.markPRReady).toHaveBeenCalledWith("org/repo", 10);
    expect(client.commentOnPR).toHaveBeenCalledWith(
      "org/repo",
      10,
      "All AI checks passed. Ready for human review.",
    );
  });

  it("does nothing for any other state even with a PR present", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.syncState(makeRun({ state: RunState.Implementing }));

    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  function makeFinding(overrides: Partial<Finding> = {}): Finding {
    return {
      id: "f1",
      severity: "blocker",
      type: "bug",
      file: "src/a.ts",
      title: "Null deref",
      details: "Possible null dereference",
      ...overrides,
    };
  }

  it("posts each finding as an inline comment and maps finding id to comment id", async () => {
    const client = makeGitHubClient();
    client.createPRReviewComment.mockResolvedValueOnce(501).mockResolvedValueOnce(502);
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    const map = await svc.postReviewFindings(
      "org/repo",
      10,
      [makeFinding({ id: "f1" }), makeFinding({ id: "f2", lineHint: 20 })],
      "changes_requested",
    );

    expect(map.get("f1")).toBe(501);
    expect(map.get("f2")).toBe(502);
    expect(client.createPRReviewComment).toHaveBeenCalledWith(
      "org/repo",
      10,
      expect.stringContaining("[BLOCKER]"),
      "src/a.ts",
      undefined,
    );
  });

  it("omits a finding from the map when GitHub returns a falsy comment id (skipped comment)", async () => {
    const client = makeGitHubClient();
    client.createPRReviewComment.mockResolvedValueOnce(0);
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    const map = await svc.postReviewFindings("org/repo", 10, [makeFinding()], "changes_requested");

    expect(map.size).toBe(0);
  });

  it("submits an APPROVE review when the verdict is approved", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postReviewFindings("org/repo", 10, [], "approved");

    expect(client.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      10,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits a REQUEST_CHANGES review for any non-approved verdict", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postReviewFindings("org/repo", 10, [], "changes_requested");

    expect(client.submitPRReview).toHaveBeenCalledWith(
      "org/repo",
      10,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 1,
      summary: "Implemented the feature",
      filesChanged: ["src/a.ts"],
      checks: {
        lint: { status: "pass", details: "clean" },
        typecheck: { status: "pass", details: "clean" },
        tests: { status: "fail", details: "1 failing" },
      },
      notes: [],
      prDraftCreated: true,
      score: 0.75,
      scoreRationale: "Mostly solid",
      ...overrides,
    };
  }

  it("renders check icons for pass/fail and posts the body as a PR comment", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 10, makeReport());

    const [, , body] = client.commentOnPR.mock.calls[0]!;
    expect(body).toContain("Score: 75%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Tests**");
  });

  it("renders an unknown check status with the neutral icon", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postExecutionReportUpdate(
      "org/repo",
      10,
      makeReport({ checks: { lint: { status: "skip", details: "n/a" }, typecheck: { status: "pass", details: "" }, tests: { status: "pass", details: "" } } }),
    );

    const [, , body] = client.commentOnPR.mock.calls[0]!;
    expect(body).toContain(":heavy_minus_sign: **Lint**");
  });

  it("omits the files-changed section entirely when there are no files", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 10, makeReport({ filesChanged: [] }));

    const [, , body] = client.commentOnPR.mock.calls[0]!;
    expect(body).not.toContain("Files changed");
  });

  it("lists files inline when at or below the collapse threshold", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postExecutionReportUpdate(
      "org/repo",
      10,
      makeReport({ filesChanged: ["a.ts", "b.ts"] }),
    );

    const [, , body] = client.commentOnPR.mock.calls[0]!;
    expect(body).toContain("Files changed (2)");
    expect(body).not.toContain("<details>");
  });

  it("collapses files into a <details> block above the threshold", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);
    const manyFiles = Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`);

    await svc.postExecutionReportUpdate("org/repo", 10, makeReport({ filesChanged: manyFiles }));

    const [, , body] = client.commentOnPR.mock.calls[0]!;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the notes section when there are no notes, and includes it when there are", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postExecutionReportUpdate("org/repo", 10, makeReport({ notes: [] }));
    expect(client.commentOnPR.mock.calls[0]![2]).not.toContain("### Notes");

    await svc.postExecutionReportUpdate("org/repo", 10, makeReport({ notes: ["Watch out for X"] }));
    expect(client.commentOnPR.mock.calls[1]![2]).toContain("### Notes");
    expect(client.commentOnPR.mock.calls[1]![2]).toContain("Watch out for X");
  });

  it("logs a summary after posting", async () => {
    const logger = makeLogger();
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, logger as never);

    await svc.postExecutionReportUpdate("org/repo", 10, makeReport());

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ repo: "org/repo", prNumber: 10, executionVersion: 1 }),
      "Posted execution report update to PR",
    );
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
    return {
      findingId: "f1",
      status: "accepted",
      action: "Fixed the null check",
      rationale: "Added a guard clause",
      ...overrides,
    };
  }

  it("replies to the original review comment when a mapped GitHub comment id exists", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postRemediationResolutions("org/repo", 10, [makeResolution()], { f1: 501 });

    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      10,
      501,
      expect.stringContaining("accepted"),
    );
  });

  it("skips replying when there is no mapped comment id for a finding", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postRemediationResolutions("org/repo", 10, [makeResolution({ findingId: "unmapped" })], {});

    expect(client.replyToReviewComment).not.toHaveBeenCalled();
  });

  it("uses the neutral icon for an unrecognized status", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postRemediationResolutions(
      "org/repo",
      10,
      [makeResolution({ status: "surprising-status" as ResolutionItem["status"] })],
      { f1: 501 },
    );

    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      10,
      501,
      expect.stringContaining(":grey_question:"),
    );
  });

  it("posts a summary table comment covering all resolutions", async () => {
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, makeLogger() as never);

    await svc.postRemediationResolutions(
      "org/repo",
      10,
      [makeResolution({ findingId: "f1" }), makeResolution({ findingId: "f2", status: "rejected" })],
      { f1: 501 },
    );

    const summaryCall = client.commentOnPR.mock.calls.find(([, , body]: [string, number, string]) =>
      body.includes("AI Remediation Summary"),
    );
    expect(summaryCall).toBeDefined();
    const body = summaryCall![2] as string;
    expect(body).toContain("f1");
    expect(body).toContain("f2");
  });

  it("logs the resolution and reply counts", async () => {
    const logger = makeLogger();
    const client = makeGitHubClient();
    const svc = new GitHubSyncService(client as never, logger as never);

    await svc.postRemediationResolutions(
      "org/repo",
      10,
      [makeResolution({ findingId: "f1" }), makeResolution({ findingId: "f2" })],
      { f1: 501 },
    );

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ resolutionCount: 2, repliedTo: 1 }),
      "Posted remediation resolutions to PR",
    );
  });
});
