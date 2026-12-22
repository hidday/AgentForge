import { describe, it, expect, vi } from "vitest";
import { GitHubSyncService } from "../../src/sync/githubSync.js";
import type { ResolutionItem } from "../../src/schemas/remediation.js";

function makeGithubClient() {
  return {
    markPRReady: vi.fn().mockResolvedValue(undefined),
    commentOnPR: vi.fn().mockResolvedValue(undefined),
    createPRReviewComment: vi.fn().mockResolvedValue(101),
    submitPRReview: vi.fn().mockResolvedValue(undefined),
    replyToReviewComment: vi.fn().mockResolvedValue(undefined),
  };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeResolution(overrides: Partial<ResolutionItem> = {}): ResolutionItem {
  return {
    findingId: "f1",
    status: "accepted",
    action: "Added parameterized query",
    rationale: "Prevents SQL injection",
    ...overrides,
  } as ResolutionItem;
}

describe("GitHubSyncService.postRemediationResolutions - inline reply fallback icon", () => {
  it("uses the fallback icon in the inline reply body (not just the summary row) for an unknown status with a mapped comment id", async () => {
    const githubClient = makeGithubClient();
    const svc = new GitHubSyncService(githubClient as never, makeLogger());

    await svc.postRemediationResolutions(
      "test-repo",
      42,
      [makeResolution({ findingId: "f1", status: "unknown_status" as unknown as ResolutionItem["status"] })],
      { f1: 77 },
    );

    expect(githubClient.replyToReviewComment).toHaveBeenCalledTimes(1);
    const replyBody = githubClient.replyToReviewComment.mock.calls[0][3] as string;
    expect(replyBody).toContain(":grey_question:");
  });
});
