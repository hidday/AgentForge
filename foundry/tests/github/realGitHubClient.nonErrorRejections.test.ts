import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRepos = { get: vi.fn() };
const mockGit = { getRef: vi.fn(), createRef: vi.fn() };
const mockPulls = {
  create: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
  createReviewComment: vi.fn(),
  createReplyForReviewComment: vi.fn(),
  createReview: vi.fn(),
};
const mockIssues = { createComment: vi.fn(), listComments: vi.fn() };
const mockGraphql = vi.fn();

vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn().mockImplementation(() => ({
    repos: mockRepos,
    git: mockGit,
    pulls: mockPulls,
    issues: mockIssues,
    graphql: mockGraphql,
  })),
}));

const { RealGitHubClient } = await import("../../src/github/realGitHubClient.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

describe("RealGitHubClient — non-Error rejection values", () => {
  let logger: ReturnType<typeof makeLogger>;
  let client: InstanceType<typeof RealGitHubClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    logger = makeLogger();
    client = new RealGitHubClient("test-token", logger as never);
  });

  it("verifyRepoAccess stringifies a non-Error rejection (e.g. a plain string throw)", async () => {
    mockRepos.get.mockRejectedValue("connection reset");

    await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(/Original: connection reset/);
  });

  it("wrapError (via createBranch) stringifies a non-Error rejection", async () => {
    mockRepos.get.mockResolvedValue({ data: { default_branch: "main" } });
    mockGit.getRef.mockResolvedValue({ data: { object: { sha: "abc123" } } });
    mockGit.createRef.mockRejectedValue({ weird: "object-shaped error" });

    await expect(client.createBranch("acme/repo", "ai/run-1")).rejects.toThrow(
      /GitHub createBranch failed.*\[object Object\]/s,
    );
  });

  it("createDraftPR stringifies a non-Error 422 rejection when checking for field-validation errors", async () => {
    const err = { status: 422, body: "weird shape" };
    mockPulls.create.mockRejectedValue(err);
    mockPulls.list.mockResolvedValue({ data: [] });

    await expect(
      client.createDraftPR("acme/repo", "feature", "main", "title", "body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });

  it("replyToReviewComment logs and swallows a non-Error rejection instead of throwing", async () => {
    mockPulls.createReplyForReviewComment.mockRejectedValue("transient failure");

    await expect(
      client.replyToReviewComment("acme/repo", 1, 99, "reply body"),
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ error: "transient failure" }),
      "Failed to reply to PR review comment, skipping",
    );
  });

  it("submitPRReview stringifies a non-Error rejection when checking the own-PR fallback condition", async () => {
    mockPulls.createReview.mockRejectedValue(42);

    await expect(
      client.submitPRReview("acme/repo", 1, "looks good", "APPROVE"),
    ).rejects.toThrow(/GitHub submitPRReview failed.*: 42/s);
  });
});
