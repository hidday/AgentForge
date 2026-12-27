import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { GitHubClient } from "../../src/github/githubClient.js";
import type { Logger } from "../../src/utils/logger.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeLogger(): { debug: ReturnType<typeof vi.fn>; info: ReturnType<typeof vi.fn> } & Logger {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    child: () => makeLogger(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

function makeGithubClient(): { [K in keyof GitHubClient]: ReturnType<typeof vi.fn> } {
  return {
    verifyRepoAccess: vi.fn().mockResolvedValue(undefined),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
    createBranch: vi.fn().mockResolvedValue(undefined),
    createDraftPR: vi.fn().mockResolvedValue(1),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    getPRDiff: vi.fn().mockResolvedValue(""),
    markPRReady: vi.fn().mockResolvedValue(undefined),
    listPRComments: vi.fn().mockResolvedValue([]),
    createPRReviewComment: vi.fn().mockResolvedValue(1000),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
  };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "PRY-1",
    linearIssueDescription: null,
    linearIssueTitle: "Title",
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: "ai/pry-1",
    prNumber: 7,
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/acme-widgets",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  it("does nothing when the run has no PR number", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    await svc.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });

  it("does nothing when the run has a PR but is not ready for human review", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    await svc.syncState(makeRun({ prNumber: 7, state: RunState.Implementing }));

    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and posts a comment when the run is ready for human review", async () => {
    const client = makeGithubClient();
    const logger = makeLogger();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, logger);

    const run = makeRun({ prNumber: 7, state: RunState.ReadyForHumanReview, repo: "acme/widgets" });
    await svc.syncState(run);

    expect(client.markPRReady).toHaveBeenCalledWith("acme/widgets", 7);
    expect(client.commentOnPR).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      "All AI checks passed. Ready for human review.",
    );
    expect(logger.debug).toHaveBeenCalledWith(
      { repo: "acme/widgets", prNumber: 7 },
      "Marked PR ready for review",
    );
  });
});

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "blocker",
    type: "bug",
    file: "src/foo.ts",
    title: "Null deref",
    details: "foo can be null here",
    ...overrides,
  };
}

describe("GitHubSyncService.postReviewFindings", () => {
  it("posts one inline comment per finding and maps finding ids to comment ids", async () => {
    const client = makeGithubClient();
    client.createPRReviewComment
      .mockResolvedValueOnce(1001)
      .mockResolvedValueOnce(1002);
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const findings = [
      makeFinding({ id: "f1", severity: "blocker", lineHint: 10 }),
      makeFinding({ id: "f2", severity: "nit", title: "Style nit", details: "Use const" }),
    ];

    const map = await svc.postReviewFindings("acme/widgets", 7, findings, "changes_requested");

    expect(client.createPRReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      "**[BLOCKER]** Null deref\n\nfoo can be null here",
      "src/foo.ts",
      10,
    );
    expect(client.createPRReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      "**[NIT]** Style nit\n\nUse const",
      "src/foo.ts",
      undefined,
    );
    expect(map.get("f1")).toBe(1001);
    expect(map.get("f2")).toBe(1002);
  });

  it("omits findings from the map when createPRReviewComment returns a falsy id", async () => {
    const client = makeGithubClient();
    client.createPRReviewComment.mockResolvedValueOnce(0);
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const map = await svc.postReviewFindings(
      "acme/widgets",
      7,
      [makeFinding({ id: "f1" })],
      "approved",
    );

    expect(map.has("f1")).toBe(false);
  });

  it("submits an APPROVE review when the verdict is approved", async () => {
    const client = makeGithubClient();
    const logger = makeLogger();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, logger);

    const findings = [makeFinding()];
    await svc.postReviewFindings("acme/widgets", 7, findings, "approved");

    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      "AI Code Review: Approved\n\n1 finding(s) posted as inline comments.",
      "APPROVE",
    );
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: "acme/widgets",
        prNumber: 7,
        findingsCount: 1,
        verdict: "approved",
        mappedComments: 1,
      }),
      "Posted review findings as PR review comments",
    );
  });

  it("submits a REQUEST_CHANGES review for any non-approved verdict", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    await svc.postReviewFindings("acme/widgets", 7, [], "changes_requested");

    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      "AI Code Review: Changes Requested\n\n0 finding(s) posted as inline comments.",
      "REQUEST_CHANGES",
    );
  });
});

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: ["src/a.ts", "src/b.ts"],
    checks: {
      lint: { status: "pass", details: "No issues" },
      typecheck: { status: "pass", details: "No issues" },
      tests: { status: "fail", details: "2 failing" },
    },
    notes: ["Followed existing patterns"],
    prDraftCreated: true,
    score: 0.85,
    scoreRationale: "Minor test failures remain",
    ...overrides,
  };
}

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  it("posts a formatted comment with a short file list for few files changed", async () => {
    const client = makeGithubClient();
    const logger = makeLogger();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, logger);

    const report = makeExecutionReport();
    await svc.postExecutionReportUpdate("acme/widgets", 7, report);

    expect(client.commentOnPR).toHaveBeenCalledTimes(1);
    const [repo, prNumber, body] = client.commentOnPR.mock.calls[0] as [string, number, string];
    expect(repo).toBe("acme/widgets");
    expect(prNumber).toBe(7);
    expect(body).toContain("## AI Execution Report (v1) -- Score: 85%");
    expect(body).toContain("*Minor test failures remain*");
    expect(body).toContain(":white_check_mark: **Lint** -- No issues");
    expect(body).toContain(":x: **Tests** -- 2 failing");
    expect(body).toContain("### Files changed (2)");
    expect(body).toContain("- `src/a.ts`");
    expect(body).not.toContain("<details>");
    expect(body).toContain("### Notes");
    expect(body).toContain("- Followed existing patterns");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: "acme/widgets",
        prNumber: 7,
        executionVersion: 1,
        score: 0.85,
        filesChanged: 2,
      }),
      "Posted execution report update to PR",
    );
  });

  it("collapses the file list behind <details> when more than 8 files changed", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${String(i)}.ts`);
    const report = makeExecutionReport({ filesChanged: manyFiles });
    await svc.postExecutionReportUpdate("acme/widgets", 7, report);

    const [, , body] = client.commentOnPR.mock.calls[0] as [string, number, string];
    expect(body).toContain("<details>");
    expect(body).toContain("<summary><strong>Files changed (9)</strong></summary>");
    expect(body).toContain("- `src/file8.ts`");
  });

  it("omits the files and notes sections entirely when both are empty", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const report = makeExecutionReport({ filesChanged: [], notes: [] });
    await svc.postExecutionReportUpdate("acme/widgets", 7, report);

    const [, , body] = client.commentOnPR.mock.calls[0] as [string, number, string];
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
  });

  it("renders the skip icon for checks with a skip status", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const report = makeExecutionReport({
      checks: {
        lint: { status: "skip", details: "Not run" },
        typecheck: { status: "pass", details: "OK" },
        tests: { status: "pass", details: "OK" },
      },
    });
    await svc.postExecutionReportUpdate("acme/widgets", 7, report);

    const [, , body] = client.commentOnPR.mock.calls[0] as [string, number, string];
    expect(body).toContain(":heavy_minus_sign: **Lint** -- Not run");
  });
});

function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
  return {
    findingId: "f1",
    status: "accepted",
    action: "Added a null check",
    rationale: "Prevents the crash",
    ...overrides,
  };
}

describe("GitHubSyncService.postRemediationResolutions", () => {
  it("replies to the mapped review comment and posts a summary table", async () => {
    const client = makeGithubClient();
    const logger = makeLogger();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, logger);

    const resolutions = [makeResolution({ findingId: "f1", status: "accepted" })];
    await svc.postRemediationResolutions("acme/widgets", 7, resolutions, { f1: 1001 });

    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      1001,
      ":white_check_mark: **accepted**\n\n**Action:** Added a null check\n**Rationale:** Prevents the crash",
    );
    expect(client.commentOnPR).toHaveBeenCalledTimes(1);
    const [, , summaryBody] = client.commentOnPR.mock.calls[0] as [string, number, string];
    expect(summaryBody).toContain("## AI Remediation Summary");
    expect(summaryBody).toContain("| :white_check_mark: **f1** | accepted | Added a null check | Prevents the crash |");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({
        repo: "acme/widgets",
        prNumber: 7,
        resolutionCount: 1,
        repliedTo: 1,
      }),
      "Posted remediation resolutions to PR",
    );
  });

  it("skips replying when a finding has no mapped GitHub comment id", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const resolutions = [makeResolution({ findingId: "unmapped" })];
    await svc.postRemediationResolutions("acme/widgets", 7, resolutions, {});

    expect(client.replyToReviewComment).not.toHaveBeenCalled();
    expect(client.commentOnPR).toHaveBeenCalledTimes(1);
  });

  it("uses the rejected and partially_addressed icons and falls back for unknown statuses", async () => {
    const client = makeGithubClient();
    const svc = new GitHubSyncService(client as unknown as GitHubClient, makeLogger());

    const resolutions = [
      makeResolution({ findingId: "f1", status: "rejected" }),
      makeResolution({ findingId: "f2", status: "partially_addressed" }),
      makeResolution({ findingId: "f3", status: "weird_status" as ResolutionItem["status"] }),
    ];
    await svc.postRemediationResolutions(
      "acme/widgets",
      7,
      resolutions,
      { f1: 1, f2: 2, f3: 3 },
    );

    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      1,
      expect.stringContaining(":no_entry_sign: **rejected**"),
    );
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      2,
      expect.stringContaining(":warning: **partially addressed**"),
    );
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      3,
      expect.stringContaining(":grey_question: **weird status**"),
    );

    const [, , summaryBody] = client.commentOnPR.mock.calls[0] as [string, number, string];
    expect(summaryBody).toContain("| :grey_question: **f3** |");
  });
});
