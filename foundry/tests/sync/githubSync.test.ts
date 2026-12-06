import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem, ResolutionStatus } from "../../src/schemas/remediation.js";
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
    branchName: "ai/run-1",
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

function makeGithubClientMock() {
  return {
    verifyRepoAccess: vi.fn().mockResolvedValue(undefined),
    getDefaultBranch: vi.fn().mockResolvedValue("main"),
    createBranch: vi.fn().mockResolvedValue(undefined),
    createDraftPR: vi.fn().mockResolvedValue(1),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    getPRDiff: vi.fn().mockResolvedValue(""),
    markPRReady: vi.fn().mockResolvedValue(undefined),
    listPRComments: vi.fn().mockResolvedValue([]),
    createPRReviewComment: vi.fn().mockResolvedValue(500),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
  };
}

function makeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "important",
    type: "bug",
    file: "src/foo.ts",
    title: "Some finding",
    details: "Some details",
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Did the thing",
    filesChanged: [],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "all green" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "Looks good",
    ...overrides,
  };
}

function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
  return {
    findingId: "f1",
    status: "accepted",
    action: "Fixed it",
    rationale: "Because reasons",
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  let githubClient: ReturnType<typeof makeGithubClientMock>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    githubClient = makeGithubClientMock();
    logger = makeLogger();
    service = new GitHubSyncService(githubClient as never, logger as never);
  });

  it("does nothing when the run has no PR number", async () => {
    await service.syncState(makeRun({ prNumber: null }));
    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });

  it("does nothing when the run has a PR number but is not ReadyForHumanReview", async () => {
    await service.syncState(makeRun({ prNumber: 7, state: RunState.Implementing }));
    expect(githubClient.markPRReady).not.toHaveBeenCalled();
    expect(githubClient.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when state is ReadyForHumanReview", async () => {
    const run = makeRun({ prNumber: 7, state: RunState.ReadyForHumanReview, repo: "acme/repo" });
    await service.syncState(run);

    expect(githubClient.markPRReady).toHaveBeenCalledWith("acme/repo", 7);
    expect(githubClient.commentOnPR).toHaveBeenCalledWith(
      "acme/repo",
      7,
      "All AI checks passed. Ready for human review.",
    );
    expect(logger.debug).toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  let githubClient: ReturnType<typeof makeGithubClientMock>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    githubClient = makeGithubClientMock();
    logger = makeLogger();
    service = new GitHubSyncService(githubClient as never, logger as never);
  });

  it("posts a review comment per finding and maps finding id to comment id", async () => {
    githubClient.createPRReviewComment
      .mockResolvedValueOnce(501)
      .mockResolvedValueOnce(502);

    const findings = [
      makeFinding({ id: "f1", severity: "blocker", lineHint: 10 }),
      makeFinding({ id: "f2", severity: "nit" }),
    ];

    const map = await service.postReviewFindings("acme/repo", 7, findings, "approved");

    expect(githubClient.createPRReviewComment).toHaveBeenNthCalledWith(
      1,
      "acme/repo",
      7,
      expect.stringContaining("BLOCKER"),
      "src/foo.ts",
      10,
    );
    expect(githubClient.createPRReviewComment).toHaveBeenNthCalledWith(
      2,
      "acme/repo",
      7,
      expect.stringContaining("NIT"),
      "src/foo.ts",
      undefined,
    );
    expect(map.get("f1")).toBe(501);
    expect(map.get("f2")).toBe(502);
  });

  it("does not map a finding when createPRReviewComment returns a falsy id", async () => {
    githubClient.createPRReviewComment.mockResolvedValueOnce(0);

    const map = await service.postReviewFindings(
      "acme/repo",
      7,
      [makeFinding({ id: "f1" })],
      "approved",
    );

    expect(map.has("f1")).toBe(false);
  });

  it("submits an APPROVE review when verdict is approved", async () => {
    await service.postReviewFindings("acme/repo", 7, [], "approved");
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      7,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits a REQUEST_CHANGES review when verdict is not approved", async () => {
    await service.postReviewFindings("acme/repo", 7, [], "changes_requested");
    expect(githubClient.submitPRReview).toHaveBeenCalledWith(
      "acme/repo",
      7,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  let githubClient: ReturnType<typeof makeGithubClientMock>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    githubClient = makeGithubClientMock();
    logger = makeLogger();
    service = new GitHubSyncService(githubClient as never, logger as never);
  });

  it("renders a score percentage and check icons for pass/fail/skip", async () => {
    const report = makeExecutionReport({
      score: 0.753,
      checks: {
        lint: { status: "pass", details: "clean" },
        typecheck: { status: "fail", details: "errors found" },
        tests: { status: "skip", details: "not run" },
      },
    });

    await service.postExecutionReportUpdate("acme/repo", 7, report);

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).toContain("Score: 75%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Typecheck**");
    expect(body).toContain(":heavy_minus_sign: **Tests**");
  });

  it("lists files inline when at or below the collapse threshold", async () => {
    const report = makeExecutionReport({ filesChanged: ["a.ts", "b.ts"] });
    await service.postExecutionReportUpdate("acme/repo", 7, report);

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).toContain("Files changed (2)");
    expect(body).not.toContain("<details>");
  });

  it("collapses files into a <details> block above the threshold", async () => {
    const report = makeExecutionReport({
      filesChanged: Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`),
    });
    await service.postExecutionReportUpdate("acme/repo", 7, report);

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files section entirely when there are no files changed", async () => {
    const report = makeExecutionReport({ filesChanged: [] });
    await service.postExecutionReportUpdate("acme/repo", 7, report);

    const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(body).not.toContain("Files changed");
  });

  it("includes a notes section only when notes are present", async () => {
    const withNotes = makeExecutionReport({ notes: ["Watch out for X"] });
    await service.postExecutionReportUpdate("acme/repo", 7, withNotes);
    const bodyWithNotes = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(bodyWithNotes).toContain("### Notes");
    expect(bodyWithNotes).toContain("Watch out for X");

    githubClient.commentOnPR.mockClear();
    const withoutNotes = makeExecutionReport({ notes: [] });
    await service.postExecutionReportUpdate("acme/repo", 7, withoutNotes);
    const bodyWithoutNotes = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(bodyWithoutNotes).not.toContain("### Notes");
  });

  it("logs the update with key report metadata", async () => {
    const report = makeExecutionReport({ executionVersion: 3, filesChanged: ["a.ts"] });
    await service.postExecutionReportUpdate("acme/repo", 7, report);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ executionVersion: 3, filesChanged: 1 }),
      "Posted execution report update to PR",
    );
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  let githubClient: ReturnType<typeof makeGithubClientMock>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    githubClient = makeGithubClientMock();
    logger = makeLogger();
    service = new GitHubSyncService(githubClient as never, logger as never);
  });

  it("replies to the mapped GitHub comment for each resolution with a known comment id", async () => {
    const resolutions = [makeResolution({ findingId: "f1", status: "accepted" })];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 501 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      7,
      501,
      expect.stringContaining(":white_check_mark:"),
    );
  });

  it("skips replying when a resolution has no mapped comment id", async () => {
    const resolutions = [makeResolution({ findingId: "unmapped" })];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, {});

    expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
  });

  it("uses the rejected icon for rejected resolutions", async () => {
    const resolutions = [makeResolution({ findingId: "f1", status: "rejected" })];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 501 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      7,
      501,
      expect.stringContaining(":no_entry_sign:"),
    );
  });

  it("uses the warning icon for partially_addressed resolutions", async () => {
    const resolutions = [makeResolution({ findingId: "f1", status: "partially_addressed" })];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 501 });

    expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
      "acme/repo",
      7,
      501,
      expect.stringContaining(":warning:"),
    );
  });

  it("falls back to the grey-question icon for an unrecognized status", async () => {
    const resolutions = [
      makeResolution({
        findingId: "f1",
        status: "mystery" as unknown as ResolutionStatus,
      }),
    ];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 501 });

    const summaryBody = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(summaryBody).toContain(":grey_question:");
  });

  it("posts a markdown summary table of all resolutions", async () => {
    const resolutions = [
      makeResolution({ findingId: "f1", status: "accepted", action: "Act1", rationale: "R1" }),
      makeResolution({ findingId: "f2", status: "rejected", action: "Act2", rationale: "R2" }),
    ];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 501 });

    const summaryBody = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
    expect(summaryBody).toContain("## AI Remediation Summary");
    expect(summaryBody).toContain("f1");
    expect(summaryBody).toContain("Act1");
    expect(summaryBody).toContain("f2");
    expect(summaryBody).toContain("Act2");
  });

  it("logs the resolution counts", async () => {
    const resolutions = [makeResolution({ findingId: "f1" })];
    await service.postRemediationResolutions("acme/repo", 7, resolutions, { f1: 501 });

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ resolutionCount: 1, repliedTo: 1 }),
      "Posted remediation resolutions to PR",
    );
  });
});
