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
    linearIssueIdentifier: "LIN-1",
    linearIssueDescription: null,
    linearIssueTitle: null,
    linearIssueUrl: null,
    repo: "org/repo",
    branchName: "ai/run-1",
    prNumber: 42,
    state: RunState.Implementing,
    planVersion: 1,
    approvedPlanVersion: null,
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
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "f1",
    severity: "important",
    type: "bug",
    file: "src/a.ts",
    title: "Possible null deref",
    details: "Explain the issue here.",
    ...overrides,
  };
}

function makeExecutionReport(overrides: Partial<ExecutionReport> = {}): ExecutionReport {
  return {
    executionVersion: 1,
    summary: "Implemented the feature.",
    filesChanged: [],
    checks: {
      lint: { status: "pass", details: "clean" },
      typecheck: { status: "pass", details: "clean" },
      tests: { status: "pass", details: "42 passed" },
    },
    notes: [],
    prDraftCreated: true,
    score: 0.9,
    scoreRationale: "All checks passed.",
    ...overrides,
  };
}

describe("GitHubSyncService", () => {
  let githubClient: ReturnType<typeof makeGitHubClient>;
  let logger: ReturnType<typeof makeLogger>;
  let service: GitHubSyncService;

  beforeEach(() => {
    githubClient = makeGitHubClient();
    logger = makeLogger();
    service = new GitHubSyncService(githubClient as never, logger as never);
  });

  describe("syncState", () => {
    it("does nothing when the run has no PR number yet", async () => {
      await service.syncState(makeRun({ prNumber: null, state: RunState.ReadyForHumanReview }));

      expect(githubClient.markPRReady).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).not.toHaveBeenCalled();
    });

    it("does nothing when the run state is not ReadyForHumanReview", async () => {
      await service.syncState(makeRun({ state: RunState.Implementing }));

      expect(githubClient.markPRReady).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).not.toHaveBeenCalled();
    });

    it("marks the PR ready and comments when the run is ReadyForHumanReview", async () => {
      await service.syncState(makeRun({ state: RunState.ReadyForHumanReview, prNumber: 42 }));

      expect(githubClient.markPRReady).toHaveBeenCalledWith("org/repo", 42);
      expect(githubClient.commentOnPR).toHaveBeenCalledWith(
        "org/repo",
        42,
        "All AI checks passed. Ready for human review.",
      );
      expect(logger.debug).toHaveBeenCalled();
    });
  });

  describe("postReviewFindings", () => {
    it("posts one review comment per finding and maps finding id to comment id", async () => {
      githubClient.createPRReviewComment
        .mockResolvedValueOnce(1001)
        .mockResolvedValueOnce(1002);

      const findings = [makeFinding({ id: "f1" }), makeFinding({ id: "f2", severity: "nit" })];

      const map = await service.postReviewFindings("org/repo", 42, findings, "changes_requested");

      expect(githubClient.createPRReviewComment).toHaveBeenNthCalledWith(
        1,
        "org/repo",
        42,
        expect.stringContaining("[IMPORTANT]"),
        "src/a.ts",
        undefined,
      );
      expect(map.get("f1")).toBe(1001);
      expect(map.get("f2")).toBe(1002);
      expect(githubClient.submitPRReview).toHaveBeenCalledWith(
        "org/repo",
        42,
        expect.stringContaining("Changes Requested"),
        "REQUEST_CHANGES",
      );
    });

    it("skips mapping a finding whose comment creation returned a falsy id (0)", async () => {
      githubClient.createPRReviewComment.mockResolvedValue(0);

      const map = await service.postReviewFindings("org/repo", 42, [makeFinding()], "approved");

      expect(map.size).toBe(0);
      expect(githubClient.submitPRReview).toHaveBeenCalledWith(
        "org/repo",
        42,
        expect.stringContaining("Approved"),
        "APPROVE",
      );
    });

    it("submits an APPROVE review when the verdict is approved", async () => {
      githubClient.createPRReviewComment.mockResolvedValue(1001);

      await service.postReviewFindings("org/repo", 42, [makeFinding()], "approved");

      expect(githubClient.submitPRReview).toHaveBeenCalledWith(
        "org/repo",
        42,
        expect.any(String),
        "APPROVE",
      );
    });

    it("handles an empty findings list", async () => {
      const map = await service.postReviewFindings("org/repo", 42, [], "approved");

      expect(map.size).toBe(0);
      expect(githubClient.createPRReviewComment).not.toHaveBeenCalled();
      expect(githubClient.submitPRReview).toHaveBeenCalledWith(
        "org/repo",
        42,
        expect.stringContaining("0 finding(s)"),
        "APPROVE",
      );
    });
  });

  describe("postExecutionReportUpdate", () => {
    it("posts a formatted comment with a score percentage and check rows", async () => {
      await service.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ score: 0.875 }));

      expect(githubClient.commentOnPR).toHaveBeenCalledTimes(1);
      const body = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(body).toContain("Score: 88%");
      expect(body).toContain(":white_check_mark: **Lint**");
      expect(logger.info).toHaveBeenCalled();
    });

    it("lists files directly when there are 8 or fewer files changed", async () => {
      await service.postExecutionReportUpdate(
        "org/repo",
        42,
        makeExecutionReport({ filesChanged: ["src/a.ts", "src/b.ts"] }),
      );

      const body = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(body).toContain("Files changed (2)");
      expect(body).not.toContain("<details>");
    });

    it("collapses the file list behind <details> when there are more than 8 files", async () => {
      const files = Array.from({ length: 9 }, (_, i) => `src/file${String(i)}.ts`);
      await service.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ filesChanged: files }));

      const body = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(body).toContain("<details>");
      expect(body).toContain("Files changed (9)");
    });

    it("omits the files section entirely when no files changed", async () => {
      await service.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ filesChanged: [] }));

      const body = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(body).not.toContain("Files changed");
    });

    it("includes a notes section when notes are present and omits it when empty", async () => {
      await service.postExecutionReportUpdate(
        "org/repo",
        42,
        makeExecutionReport({ notes: ["Watch out for X"] }),
      );
      const withNotes = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(withNotes).toContain("### Notes");
      expect(withNotes).toContain("Watch out for X");

      githubClient.commentOnPR.mockClear();
      await service.postExecutionReportUpdate("org/repo", 42, makeExecutionReport({ notes: [] }));
      const withoutNotes = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(withoutNotes).not.toContain("### Notes");
    });

    it("renders a failing and a skipped check with the correct icons", async () => {
      await service.postExecutionReportUpdate(
        "org/repo",
        42,
        makeExecutionReport({
          checks: {
            lint: { status: "fail", details: "2 errors" },
            typecheck: { status: "skip", details: "not run" },
            tests: { status: "pass", details: "ok" },
          },
        }),
      );

      const body = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(body).toContain(":x: **Lint**");
      expect(body).toContain(":heavy_minus_sign: **Typecheck**");
    });
  });

  describe("postRemediationResolutions", () => {
    function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
      return {
        findingId: "f1",
        status: "accepted",
        action: "Fixed the null check",
        rationale: "Added a guard clause",
        ...overrides,
      };
    }

    it("replies to each PR comment that has a known findingId mapping and posts a summary", async () => {
      await service.postRemediationResolutions(
        "org/repo",
        42,
        [makeResolution({ findingId: "f1" }), makeResolution({ findingId: "f2", status: "rejected" })],
        { f1: 1001 },
      );

      expect(githubClient.replyToReviewComment).toHaveBeenCalledTimes(1);
      expect(githubClient.replyToReviewComment).toHaveBeenCalledWith(
        "org/repo",
        42,
        1001,
        expect.stringContaining("accepted"),
      );
      expect(githubClient.commentOnPR).toHaveBeenCalledTimes(1);
      const summary = githubClient.commentOnPR.mock.calls[0][2] as string;
      expect(summary).toContain("AI Remediation Summary");
      expect(summary).toContain("f1");
      expect(summary).toContain("f2");
      expect(logger.info).toHaveBeenCalled();
    });

    it("skips replying for a resolution whose findingId has no comment mapping", async () => {
      await service.postRemediationResolutions("org/repo", 42, [makeResolution({ findingId: "unknown" })], {});

      expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).toHaveBeenCalledTimes(1);
    });

    it("uses the fallback icon for a status value outside the known set", async () => {
      const resolution = {
        findingId: "f1",
        status: "escalated",
        action: "a",
        rationale: "r",
      } as unknown as ResolutionItem;

      await service.postRemediationResolutions("org/repo", 42, [resolution], { f1: 1001 });

      const replyBody = githubClient.replyToReviewComment.mock.calls[0][3] as string;
      expect(replyBody).toContain(":grey_question:");
    });

    it("renders the partially_addressed status with its warning icon", async () => {
      await service.postRemediationResolutions(
        "org/repo",
        42,
        [{ findingId: "f1", status: "partially_addressed", action: "a", rationale: "r" }],
        { f1: 1001 },
      );

      const replyBody = githubClient.replyToReviewComment.mock.calls[0][3] as string;
      expect(replyBody).toContain(":warning:");
    });

    it("handles an empty resolutions list", async () => {
      await service.postRemediationResolutions("org/repo", 42, [], {});

      expect(githubClient.replyToReviewComment).not.toHaveBeenCalled();
      expect(githubClient.commentOnPR).toHaveBeenCalledTimes(1);
    });
  });
});
