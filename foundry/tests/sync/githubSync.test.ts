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
    linearIssueId: "LIN-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "acme/widgets",
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: null,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/repo",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "important",
    type: "bug",
    file: "src/a.ts",
    title: "Possible null deref",
    details: "This could crash.",
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 2,
    summary: "Implemented the feature.",
    filesChanged: [],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "all green" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.95,
    scoreRationale: "All checks passed.",
    ...overrides,
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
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

describe("GitHubSyncService", () => {
  let githubClient: ReturnType<typeof makeGithubClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    githubClient = makeGithubClient();
    logger = makeLogger();
    service = new GitHubSyncService(githubClient as never, logger as never);
  });

  describe("syncState", () => {
    it("does nothing (boundary) when the run has no PR number", async () => {
      await service.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

      expect(githubClient.markPRReady).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).not.toHaveBeenCalled();
    });

    it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
      await service.syncState(makeRun({ prNumber: 42, state: RunState.ReadyForHumanReview }));

      expect(githubClient.markPRReady).toHaveBeenCalledWith("acme/widgets", 42);
      expect(githubClient.commentOnPR).toHaveBeenCalledWith(
        "acme/widgets",
        42,
        "All AI checks passed. Ready for human review.",
      );
    });

    it("does nothing for a PR-bearing run in a non-terminal state", async () => {
      await service.syncState(makeRun({ prNumber: 42, state: RunState.Implementing }));

      expect(githubClient.markPRReady).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).not.toHaveBeenCalled();
    });
  });

  describe("postReviewFindings", () => {
    it("returns an empty map and submits an APPROVE review for an empty findings list (boundary)", async () => {
      githubClient.submitPRReview.mockResolvedValue(undefined);

      const map = await service.postReviewFindings("acme/widgets", 42, [], "approved");

      expect(map.size).toBe(0);
      expect(githubClient.createPRReviewComment).not.toHaveBeenCalled();
      expect(githubClient.submitPRReview).toHaveBeenCalledWith(
        "acme/widgets",
        42,
        expect.stringContaining("Approved"),
        "APPROVE",
      );
    });

    it("maps findings to comment ids, skipping falsy (0) comment ids, and submits REQUEST_CHANGES for a non-approved verdict", async () => {
      const findingA = makeFinding({ id: "a", severity: "blocker" });
      const findingB = makeFinding({ id: "b", severity: "nit" });
      githubClient.createPRReviewComment.mockResolvedValueOnce(501).mockResolvedValueOnce(0);

      const map = await service.postReviewFindings(
        "acme/widgets",
        42,
        [findingA, findingB],
        "changes_requested",
      );

      expect(map.get("a")).toBe(501);
      expect(map.has("b")).toBe(false);
      expect(githubClient.submitPRReview).toHaveBeenCalledWith(
        "acme/widgets",
        42,
        expect.stringContaining("Changes Requested"),
        "REQUEST_CHANGES",
      );
    });

    it("posts each finding as a review comment with severity and details in the body", async () => {
      const finding = makeFinding({
        severity: "blocker",
        title: "SQL injection",
        details: "User input is concatenated directly into the query.",
        file: "src/db.ts",
        lineHint: 10,
      });
      githubClient.createPRReviewComment.mockResolvedValue(600);

      await service.postReviewFindings("acme/widgets", 42, [finding], "changes_requested");

      expect(githubClient.createPRReviewComment).toHaveBeenCalledWith(
        "acme/widgets",
        42,
        expect.stringContaining("SQL injection"),
        "src/db.ts",
        10,
      );
    });
  });

  describe("postExecutionReportUpdate", () => {
    it("omits the files-changed section (boundary) when no files changed", async () => {
      await service.postExecutionReportUpdate(
        "acme/widgets",
        42,
        makeExecutionReport({ filesChanged: [] }),
      );

      const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(body).not.toContain("Files changed");
    });

    it("lists files changed as a plain list when at or under the collapse threshold", async () => {
      const files = Array.from({ length: 8 }, (_, i) => `src/file${String(i)}.ts`);
      await service.postExecutionReportUpdate(
        "acme/widgets",
        42,
        makeExecutionReport({ filesChanged: files }),
      );

      const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(body).toContain("### Files changed (8)");
      expect(body).not.toContain("<details>");
    });

    it("collapses files changed into a <details> block above the threshold", async () => {
      const files = Array.from({ length: 9 }, (_, i) => `src/file${String(i)}.ts`);
      await service.postExecutionReportUpdate(
        "acme/widgets",
        42,
        makeExecutionReport({ filesChanged: files }),
      );

      const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(body).toContain("<details>");
      expect(body).toContain("Files changed (9)");
    });

    it("includes a Notes section only when notes are present", async () => {
      await service.postExecutionReportUpdate(
        "acme/widgets",
        42,
        makeExecutionReport({ notes: ["Watch out for X"] }),
      );
      const withNotes = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(withNotes).toContain("### Notes");
      expect(withNotes).toContain("Watch out for X");

      githubClient.commentOnPR.mockClear();
      await service.postExecutionReportUpdate("acme/widgets", 42, makeExecutionReport({ notes: [] }));
      const withoutNotes = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(withoutNotes).not.toContain("### Notes");
    });

    it("renders the correct status icon for pass, fail and skip checks", async () => {
      await service.postExecutionReportUpdate(
        "acme/widgets",
        42,
        makeExecutionReport({
          checks: {
            lint: { status: "pass", details: "ok" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skip", details: "not run" },
          },
        }),
      );

      const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(body).toContain(":white_check_mark: **Lint**");
      expect(body).toContain(":x: **Typecheck**");
      expect(body).toContain(":heavy_minus_sign: **Tests**");
    });

    it("includes the score percentage and rationale in the comment", async () => {
      await service.postExecutionReportUpdate(
        "acme/widgets",
        42,
        makeExecutionReport({ score: 0.5, scoreRationale: "Half done." }),
      );

      const body = githubClient.commentOnPR.mock.calls[0]?.[2] as string;
      expect(body).toContain("Score: 50%");
      expect(body).toContain("Half done.");
    });
  });

  describe("postRemediationResolutions", () => {
    it("does nothing with replyToReviewComment (boundary) for an empty resolutions list, but still posts a summary", async () => {
      await service.postRemediationResolutions("acme/widgets", 42, [], {});

      expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).toHaveBeenCalledWith(
        "acme/widgets",
        42,
        expect.stringContaining("AI Remediation Summary"),
      );
    });

    it("replies only to findings present in the comment map", async () => {
      const resolutions: ResolutionItem[] = [
        { findingId: "a", status: "accepted", action: "Fixed it", rationale: "Was broken" },
        { findingId: "b", status: "rejected", action: "No change", rationale: "Not a bug" },
      ];

      await service.postRemediationResolutions("acme/widgets", 42, resolutions, { a: 501 });

      expect(githubClient.replyToReviewComment).toHaveBeenCalledTimes(1);
      expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
        "acme/widgets",
        42,
        501,
        expect.stringContaining("Fixed it"),
      );
    });

    it("uses the fallback icon for an unrecognized status", async () => {
      const resolutions = [
        {
          findingId: "a",
          status: "weird-status" as ResolutionItem["status"],
          action: "Did something",
          rationale: "Because",
        },
      ];

      await service.postRemediationResolutions("acme/widgets", 42, resolutions, { a: 501 });

      const replyBody = githubClient.replyToReviewComment.mock.calls[0]?.[3] as string;
      expect(replyBody).toContain(":grey_question:");
    });
  });
});
