import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import type { ExecutionReport } from "../../src/schemas/executionReport.js";

function makeGithubClient() {
  return {
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    markPRReady: vi.fn().mockResolvedValue(undefined),
    createPRReview: vi.fn().mockResolvedValue(undefined),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("GitHubSyncService.postExecutionReportUpdate - skipped checks", () => {
  it("renders the heavy-minus-sign icon for a check with status 'skip'", async () => {
    const githubClient = makeGithubClient();
    const service = new GitHubSyncService(githubClient as never, makeLogger() as never);

    const report: ExecutionReport = {
      executionVersion: 1,
      summary: "Summary",
      scoreRationale: "Rationale",
      score: 0.8,
      checks: {
        lint: { status: "pass", details: "ok" },
        typecheck: { status: "skip", details: "not applicable" },
        tests: { status: "pass", details: "ok" },
      },
      filesChanged: [],
      notes: [],
      prDraftCreated: true,
    };

    await service.postExecutionReportUpdate("acme/repo", 42, report);

    const body = githubClient.commentOnPR.mock.calls[0][2] as string;
    expect(body).toContain(":heavy_minus_sign: **Typecheck**");
  });
});
