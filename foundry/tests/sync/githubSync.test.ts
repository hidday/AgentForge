import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import { RunState } from "../../src/domain/runState.js";
import type { Run } from "../../src/domain/types.js";
import type { GitHubClient } from "../../src/github/githubClient.js";
import type { Finding } from "../../src/schemas/review.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    linearIssueId: "issue-1",
    linearIssueIdentifier: null,
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.ReadyForHumanReview,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/run-1",
    latestArtifactVersion: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as import("../../src/utils/logger.js").Logger;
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
  } satisfies GitHubClient;
}

describe("GitHubSyncService", () => {
  let client: ReturnType<typeof makeClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    client = makeClient();
    logger = makeLogger();
    service = new GitHubSyncService(client, logger);
  });

  describe("syncState", () => {
    it("does nothing when the run has no PR number", async () => {
      await service.syncState(makeRun({ prNumber: null }));
      expect(client.markPRReady).not.toHaveBeenCalled();
      expect(client.commentOnPR).not.toHaveBeenCalled();
    });

    it("marks the PR ready and comments when the run reaches ReadyForHumanReview", async () => {
      await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 7 }));
      expect(client.markPRReady).toHaveBeenCalledWith("org/repo", 7);
      expect(client.commentOnPR).toHaveBeenCalledWith(
        "org/repo",
        7,
        expect.stringContaining("Ready for human review"),
      );
    });

    it("does not mark the PR ready for a non-terminal state", async () => {
      await service.syncState(makeRun({ state: RunState.Implementing, prNumber: 7 }));
      expect(client.markPRReady).not.toHaveBeenCalled();
      expect(client.commentOnPR).not.toHaveBeenCalled();
    });
  });

  describe("postReviewFindings", () => {
    function makeFinding(id: string, overrides: Partial<Finding> = {}): Finding {
      return {
        id,
        severity: "important",
        type: "bug",
        file: "src/foo.ts",
        title: "Off-by-one",
        details: "Loop bound is wrong.",
        ...overrides,
      };
    }

    it("posts one inline comment per finding and maps finding id to comment id", async () => {
      client.createPRReviewComment
        .mockResolvedValueOnce(111)
        .mockResolvedValueOnce(222);

      const map = await service.postReviewFindings(
        "org/repo",
        7,
        [makeFinding("f1"), makeFinding("f2", { lineHint: 10 })],
        "changes_requested",
      );

      expect(map.get("f1")).toBe(111);
      expect(map.get("f2")).toBe(222);
      expect(client.createPRReviewComment).toHaveBeenNthCalledWith(
        1,
        "org/repo",
        7,
        expect.stringContaining("[IMPORTANT]"),
        "src/foo.ts",
        undefined,
      );
      expect(client.submitPRReview).toHaveBeenCalledWith(
        "org/repo",
        7,
        expect.stringContaining("Changes Requested"),
        "REQUEST_CHANGES",
      );
    });

    it("submits an APPROVE review when the verdict is approved", async () => {
      client.createPRReviewComment.mockResolvedValue(1);
      await service.postReviewFindings("org/repo", 7, [], "approved");
      expect(client.submitPRReview).toHaveBeenCalledWith(
        "org/repo",
        7,
        expect.stringContaining("Approved"),
        "APPROVE",
      );
    });

    it("does not add a mapping when createPRReviewComment returns a falsy id", async () => {
      client.createPRReviewComment.mockResolvedValue(0);
      const map = await service.postReviewFindings("org/repo", 7, [makeFinding("f1")], "approved");
      expect(map.has("f1")).toBe(false);
    });
  });

  describe("postExecutionReportUpdate", () => {
    function makeReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
      return {
        executionVersion: 2,
        summary: "Implemented the feature.",
        filesChanged: ["src/a.ts", "src/b.ts"],
        checks: {
          lint: { status: "pass", details: "clean" },
          typecheck: { status: "pass", details: "clean" },
          tests: { status: "fail", details: "2 failing" },
        },
        notes: ["Needs a follow-up migration."],
        prDraftCreated: true,
        score: 0.75,
        scoreRationale: "Mostly solid, one failing suite.",
        ...overrides,
      };
    }

    it("posts a comment with score percentage, check icons, and a flat file list under the threshold", async () => {
      await service.postExecutionReportUpdate("org/repo", 7, makeReport());
      expect(client.commentOnPR).toHaveBeenCalledTimes(1);
      const [, , body] = client.commentOnPR.mock.calls[0];
      expect(body).toContain("Score: 75%");
      expect(body).toContain(":white_check_mark: **Lint**");
      expect(body).toContain(":x: **Tests**");
      expect(body).toContain("Files changed (2)");
      expect(body).toContain("`src/a.ts`");
      expect(body).not.toContain("<details>");
      expect(body).toContain("### Notes");
      expect(body).toContain("Needs a follow-up migration.");
    });

    it("collapses the file list into a <details> block above the threshold", async () => {
      const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
      await service.postExecutionReportUpdate("org/repo", 7, makeReport({ filesChanged: manyFiles }));
      const [, , body] = client.commentOnPR.mock.calls[0];
      expect(body).toContain("<details>");
      expect(body).toContain("Files changed (9)");
    });

    it("omits the files and notes sections when both are empty", async () => {
      await service.postExecutionReportUpdate(
        "org/repo",
        7,
        makeReport({ filesChanged: [], notes: [] }),
      );
      const [, , body] = client.commentOnPR.mock.calls[0];
      expect(body).not.toContain("Files changed");
      expect(body).not.toContain("### Notes");
    });
  });

  describe("postRemediationResolutions", () => {
    function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
      return {
        findingId: "f1",
        status: "accepted",
        action: "Fixed the loop bound.",
        rationale: "Confirmed off-by-one.",
        ...overrides,
      };
    }

    it("replies to each resolved finding that has a mapped GitHub comment id", async () => {
      await service.postRemediationResolutions(
        "org/repo",
        7,
        [makeResolution({ findingId: "f1", status: "accepted" })],
        { f1: 111 },
      );
      expect(client.replyToReviewComment).toHaveBeenCalledWith(
        "org/repo",
        7,
        111,
        expect.stringContaining("accepted"),
      );
      expect(client.commentOnPR).toHaveBeenCalledWith(
        "org/repo",
        7,
        expect.stringContaining("AI Remediation Summary"),
      );
    });

    it("skips the reply when a finding has no mapped comment id, but still posts the summary table", async () => {
      await service.postRemediationResolutions(
        "org/repo",
        7,
        [makeResolution({ findingId: "unmapped", status: "rejected" })],
        {},
      );
      expect(client.replyToReviewComment).not.toHaveBeenCalled();
      const [, , body] = client.commentOnPR.mock.calls[0];
      expect(body).toContain("unmapped");
      expect(body).toContain("rejected");
    });

    it("uses a grey-question icon for an unrecognized status", async () => {
      await service.postRemediationResolutions(
        "org/repo",
        7,
        [makeResolution({ findingId: "f2", status: "partially_addressed" })],
        { f2: 222 },
      );
      const [, , body] = client.commentOnPR.mock.calls[0];
      expect(body).toContain(":warning:");
    });
  });
});
