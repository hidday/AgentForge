import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeGitHubClient() {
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
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-1",
    linearIssueDescription: "desc",
    linearIssueTitle: "title",
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: "main",
    prNumber: 42,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/x",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe("GitHubSyncService.syncState", () => {
  let client: ReturnType<typeof makeGitHubClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    client = makeGitHubClient();
    logger = makeLogger();
    service = new GitHubSyncService(client as never, logger as never);
  });

  it("does nothing when the run has no PR yet", async () => {
    await service.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));
    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });

  it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
    const run = makeRun({ state: RunState.ReadyForHumanReview, prNumber: 7, repo: "acme/widgets" });
    await service.syncState(run);
    expect(client.markPRReady).toHaveBeenCalledWith("acme/widgets", 7);
    expect(client.commentOnPR).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      expect.stringContaining("Ready for human review"),
    );
    expect(logger.debug).toHaveBeenCalledWith(
      { repo: "acme/widgets", prNumber: 7 },
      "Marked PR ready for review",
    );
  });

  it("does not touch the PR for non-terminal states", async () => {
    await service.syncState(makeRun({ state: RunState.AIReview, prNumber: 7 }));
    expect(client.markPRReady).not.toHaveBeenCalled();
    expect(client.commentOnPR).not.toHaveBeenCalled();
  });
});

describe("GitHubSyncService.postReviewFindings", () => {
  let client: ReturnType<typeof makeGitHubClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  const findings: Finding[] = [
    { id: "f1", severity: "high", type: "bug", file: "a.ts", title: "Bug A", details: "details A" },
    { id: "f2", severity: "low", type: "style", file: "b.ts", title: "Bug B", details: "details B" },
  ];

  beforeEach(() => {
    client = makeGitHubClient();
    logger = makeLogger();
    service = new GitHubSyncService(client as never, logger as never);
  });

  it("maps only findings whose comment creation returned a truthy id", async () => {
    client.createPRReviewComment.mockResolvedValueOnce(101).mockResolvedValueOnce(0);

    const map = await service.postReviewFindings("acme/widgets", 7, findings, "approved");

    expect(client.createPRReviewComment).toHaveBeenCalledTimes(2);
    expect(client.createPRReviewComment).toHaveBeenNthCalledWith(
      1,
      "acme/widgets",
      7,
      expect.stringContaining("[HIGH]"),
      "a.ts",
      undefined,
    );
    expect(map.get("f1")).toBe(101);
    expect(map.has("f2")).toBe(false);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ findingsCount: 2, verdict: "approved", mappedComments: 1 }),
      "Posted review findings as PR review comments",
    );
  });

  it("submits an APPROVE review when the verdict is approved", async () => {
    client.createPRReviewComment.mockResolvedValue(5);
    await service.postReviewFindings("acme/widgets", 7, findings, "approved");
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      expect.stringContaining("Approved"),
      "APPROVE",
    );
  });

  it("submits a REQUEST_CHANGES review for any non-approved verdict", async () => {
    client.createPRReviewComment.mockResolvedValue(5);
    await service.postReviewFindings("acme/widgets", 7, findings, "changes_requested");
    expect(client.submitPRReview).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      expect.stringContaining("Changes Requested"),
      "REQUEST_CHANGES",
    );
  });
});

describe("GitHubSyncService.postExecutionReportUpdate", () => {
  let client: ReturnType<typeof makeGitHubClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
    return {
      executionVersion: 2,
      summary: "Implemented the feature.",
      filesChanged: ["a.ts", "b.ts"],
      checks: {
        lint: { status: "pass", details: "clean" },
        typecheck: { status: "fail", details: "2 errors" },
        tests: { status: "skip", details: "no tests changed" },
      },
      notes: ["note one"],
      prDraftCreated: true,
      score: 0.8,
      scoreRationale: "mostly good",
      ...overrides,
    };
  }

  beforeEach(() => {
    client = makeGitHubClient();
    logger = makeLogger();
    service = new GitHubSyncService(client as never, logger as never);
  });

  it("renders checks with the correct pass/fail/skip icons and an inline files list under the threshold", async () => {
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport());
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("Score: 80%");
    expect(body).toContain(":white_check_mark: **Lint**");
    expect(body).toContain(":x: **Typecheck**");
    expect(body).toContain(":heavy_minus_sign: **Tests**");
    expect(body).toContain("### Files changed (2)");
    expect(body).toContain("- `a.ts`");
    expect(body).not.toContain("<details>");
    expect(body).toContain("### Notes");
    expect(body).toContain("- note one");
  });

  it("collapses the files list behind <details> when there are more than 8 files", async () => {
    const manyFiles = Array.from({ length: 9 }, (_, i) => `file${String(i)}.ts`);
    await service.postExecutionReportUpdate("acme/widgets", 7, makeReport({ filesChanged: manyFiles }));
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain("<details>");
    expect(body).toContain("Files changed (9)");
  });

  it("omits the files and notes sections entirely when there are none", async () => {
    await service.postExecutionReportUpdate(
      "acme/widgets",
      7,
      makeReport({ filesChanged: [], notes: [] }),
    );
    const body = client.commentOnPR.mock.calls[0][2] as string;
    expect(body).not.toContain("Files changed");
    expect(body).not.toContain("### Notes");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ executionVersion: 2, filesChanged: 0 }),
      "Posted execution report update to PR",
    );
  });
});

describe("GitHubSyncService.postRemediationResolutions", () => {
  let client: ReturnType<typeof makeGitHubClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  const resolutions: ResolutionItem[] = [
    { findingId: "f1", status: "accepted", action: "fixed it", rationale: "was a real bug" },
    { findingId: "f2", status: "rejected", action: "left as-is", rationale: "not applicable" },
    { findingId: "f3", status: "partially_addressed", action: "patched part", rationale: "time" },
  ];

  beforeEach(() => {
    client = makeGitHubClient();
    logger = makeLogger();
    service = new GitHubSyncService(client as never, logger as never);
  });

  it("replies only to findings present in the comment map, using the right status icon", async () => {
    await service.postRemediationResolutions(
      "acme/widgets",
      7,
      resolutions,
      { f1: 101, f3: 103 },
    );

    expect(client.replyToReviewComment).toHaveBeenCalledTimes(2);
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      101,
      expect.stringContaining(":white_check_mark:"),
    );
    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "acme/widgets",
      7,
      103,
      expect.stringContaining(":warning:"),
    );

    const summaryBody = client.commentOnPR.mock.calls[0][2] as string;
    expect(summaryBody).toContain("| :no_entry_sign: **f2** | rejected |");
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ resolutionCount: 3, repliedTo: 2 }),
      "Posted remediation resolutions to PR",
    );
  });

  it("falls back to a question-mark icon for an unrecognized status", async () => {
    const unknown: ResolutionItem[] = [
      { findingId: "f9", status: "unknown_status" as ResolutionItem["status"], action: "n/a", rationale: "n/a" },
    ];
    await service.postRemediationResolutions("acme/widgets", 7, unknown, {});
    const summaryBody = client.commentOnPR.mock.calls[0][2] as string;
    expect(summaryBody).toContain(":grey_question:");
    expect(client.replyToReviewComment).not.toHaveBeenCalled();
  });
});
