import { describe, it, expect, vi, beforeEach } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import type { GitHubClient } from "../../src/github/githubClient.js";
import type { ResolutionItem, ResolutionStatus } from "../../src/schemas/remediation.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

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

describe("GitHubSyncService — icon fallback gaps", () => {
  let client: ReturnType<typeof makeClient>;
  let service: GitHubSyncService;

  beforeEach(() => {
    client = makeClient();
    service = new GitHubSyncService(client, makeLogger());
  });

  it("uses the heavy-minus-sign icon for a check status that is neither pass nor fail", async () => {
    const report: ExecutionReport = {
      executionVersion: 1,
      summary: "Implemented the feature.",
      filesChanged: [],
      checks: {
        lint: { status: "skip", details: "not run" },
        typecheck: { status: "pass", details: "clean" },
        tests: { status: "pass", details: "clean" },
      },
      notes: [],
      prDraftCreated: false,
      score: 0.5,
      scoreRationale: "Partial run.",
    };

    await service.postExecutionReportUpdate("org/repo", 7, report);

    const [, , body] = client.commentOnPR.mock.calls[0];
    expect(body).toContain(":heavy_minus_sign: **Lint**");
  });

  it("falls back to the grey-question icon for a status value outside the known enum (defensive guard)", async () => {
    const resolution: ResolutionItem = {
      findingId: "f3",
      status: "totally-unexpected-status" as ResolutionStatus,
      action: "Investigated",
      rationale: "Unclear category",
    };

    await service.postRemediationResolutions("org/repo", 7, [resolution], { f3: 333 });

    expect(client.replyToReviewComment).toHaveBeenCalledWith(
      "org/repo",
      7,
      333,
      expect.stringContaining(":grey_question:"),
    );
    const [, , summaryBody] = client.commentOnPR.mock.calls[0];
    expect(summaryBody).toContain(":grey_question:");
  });
});
