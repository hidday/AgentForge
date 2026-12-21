import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: "LIN-1",
    linearIssueTitle: "Title",
    linearIssueDescription: "Description",
    linearIssueUrl: "https://linear.app/team/issue/LIN-1",
    repo: "acme/widgets",
    branchName: "ai/issue-1",
    prNumber: 42,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/widgets",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Run;
}

function makeClient() {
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
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

describe("GitHubSyncService.syncState", () => {
  let client: ReturnType<typeof makeClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    client = makeClient();
    logger = makeLogger();
    service = new GitHubSyncService(client as never, logger as never);
  });

  it("does nothing when the run has no PR number", async () => {
    await service.syncState(makeRun({ prNumber: null }));
    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when state is ReadyForHumanReview", async () => {
    await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 7 }));
    expect(client.markPRReady).toHaveBeenCalledWith("acme/widgets", 7);
    expect(client.commentOnPR).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      "All AI checks passed. Ready for human review.",
    );
  });

  it("does not touch the PR for other states even when a PR number exists", async () => {
    await service.syncState(makeRun({ state: RunState.Implementing, prNumber: 7 }));
    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  let client: ReturnType<typeof makeClient>;
  let service: GitHubSyncService;

  function makeFinding(overrides: Partial<Finding> = {}): Finding {
    return {
      id: "f1",
      severity: "important",
      title: "SQL injection risk",
      details: "User input is concatenated into a query.",
      file: "src/db.ts",
      lineHint: 10,
      ...overrides,
    } as Finding;
  }

  beforeEach(() => {
    client = makeClient();
    service = new GitHubSyncService(client as never, makeLogger() as never);
  });

  it("posts one review comment per finding and maps finding id to comment id", async () => {
    client.createPRReviewComment
      .mockResolvedValueOnce(1001)
      .mockResolvedValueOnce(1002);

    const findings = [makeFinding({ id: "f1" }), makeFinding({ id: "f2", lineHint: undefined })];
    const result = await service.postReviewFindings("acme/widgets", 7, findings, "changes_requested");

    expect(client.createPRReviewComment).toHaveBeenCalledTimes(2);
    expect(client.createPRReviewComment).toHaveBeenNthCalledWith(
      1,
      "acme/widgets",
      7,
      expect.stringContaining("[IMPORTANT]"),
      "src/db.ts",
      10,
    );
    expect(result.get("f1")).toBe(1001);
    expect(result.get("f2")).toBe(1002);
  });

  it("omits a finding from the map when createPRReviewComment returns 0 (no comment created)", async () => {
    client.createPRReviewComment.mockResolvedValueOnce(0);
    const findings = [makeFinding({ id: "f1" })];
    const result = await service.postReviewFindings("acme/widgets", 7, findings, "approved");
    expect(result.has("f1")).toBe(false);
  });

  it("submits an APPROVE review when verdict is 'approved'", async () => {
    client.createPRReviewComment.mockResolvedValueOnce(1001);
    await service.postReviewFindings("acme/widgets", 7, [makeFinding()], "approved");
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits a REQUEST_CHANGES review for any non-approved verdict", async () => {
    client.createPRReviewComment.mockResolvedValueOnce(1001);
    await service.postReviewFindings("acme/widgets", 7, [makeFinding()], "changes_requested");
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });

  it("handles an empty findings list", async () => {
    const result = await service.postReviewFindings("acme/widgets", 7, [], "approved");
    expect(client.createPRReviewComment).not.toHaveBeenCalled();
    expect(result.size).toBe(0);
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      expect.stringContaining("0 finding(s)"),
      "APPROVE",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  let client: ReturnType<typeof makeClient>;
  let service: GitHubSyncService;

  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 1,
      score: 0.85,
      scoreRationale: "All checks passed with minor notes.",
      summary: "Implemented the feature.",
      checks: {
        lint: { status: "pass", details: "No issues" },
        typecheck: { status: "pass", details: "No issues" },
        tests: { status: "fail", details: "2 failing" },
      },
      filesChanged: ["src/a.ts"],
      notes: ["Followed existing conventions."],
      ...overrides,
    } as ExecutionReport;
  }

  beforeEach(() => {
    client = makeClient();
    service = new GitHubSyncService(client as never, makeLogger() as never);
  });

  it("posts a comment with score percentage and all check icons", async () => {
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport());
    expect(client.commentOnPR).toHaveBeenCalledTimes(1);
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Score: 85%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Tests**");
  });

  it("renders a 'neutral' icon for checks with unrecognized status", async () => {
    await service.postExecutionReportUpdate(
      "acme/widgets",
      7,
      makeReport({ checks: { lint: { status: "skip", details: "n/a" }, typecheck: { status: "pass", details: "" }, tests: { status: "pass", details: "" } } as never }),
    );
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain(":heavy_minus_sign: **Lint**");
  });

  it("omits the files-changed section when filesChanged is empty", async () => {
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport({ filesChanged: [] }));
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("Files changed");
  });

  it("lists files inline (no <details>) at or below the collapse threshold", async () => {
    const files = Array.from({ length: 8 }, (_, i) => `src/file${String(i)}.ts`);
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport({ filesChanged: files }));
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Files changed (8)");
    expect(body).not.toContain("<details>");
  });

  it("collapses the files list behind <details> above the threshold", async () => {
    const files = Array.from({ length: 9 }, (_, i) => `src/file${String(i)}.ts`);
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport({ filesChanged: files }));
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the notes section when notes is empty", async () => {
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport({ notes: [] }));
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("### Notes");
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  let client: ReturnType<typeof makeClient>;
  let service: GitHubSyncService;

  function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
    return {
      findingId: "f1",
      status: "accepted",
      action: "Fixed the input validation.",
      rationale: "Confirmed the vulnerable path.",
      ...overrides,
    } as ResolutionItem;
  }

  beforeEach(() => {
    client = makeClient();
    service = new GitHubSyncService(client as never, makeLogger() as never);
  });

  it("replies to the mapped GitHub comment for each resolution with a known comment id", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      [makeResolution({ findingId: "f1", status: "accepted" })],
      { f1: 1001 },
    );
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      1001,
      expect.stringContaining(":white_check_mark:"),
    );
  });

  it("skips replying when the finding has no mapped GitHub comment id", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      [makeResolution({ findingId: "unmapped" })],
      {},
    );
    expect(client.replyToReviewComment).not.toHaveBeenCalled();
  });

  it("uses the rejected icon for rejected resolutions", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      [makeResolution({ findingId: "f1", status: "rejected" })],
      { f1: 1001 },
    );
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      1001,
      expect.stringContaining(":no_entry_sign:"),
    );
  });

  it("uses the warning icon for partially_addressed resolutions", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      [makeResolution({ findingId: "f1", status: "partially_addressed" })],
      { f1: 1001 },
    );
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      1001,
      expect.stringContaining(":warning:"),
    );
  });

  it("falls back to a question-mark icon for an unrecognized status", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      [makeResolution({ findingId: "f1", status: "weird" as never })],
      { f1: 1001 },
    );
    const summary = client.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain(":grey_question:");
  });

  it("posts a single summary comment listing all resolutions as a table", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      [makeResolution({ findingId: "f1" }), makeResolution({ findingId: "f2", status: "rejected" })],
      { f1: 1001 },
    );
    expect(client.commentOnPR).toHaveBeenCalledTimes(1);
    const summary = client.commentOnPR.mock.calls[0][2] as string;
    expect(summary).toContain("AI Remediation Summary");
    expect(summary).toContain("f1");
    expect(summary).toContain("f2");
  });
});
