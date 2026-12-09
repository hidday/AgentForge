import { describe, it, expect, vi, beforeEach } from "vitest";

const mockOctokitInstance = {
  repos: { get: vi.fn() },
  git: { getRef: vi.fn(), createRef: vi.fn() },
  pulls: {
    create: vi.fn(),
    list: vi.fn(),
    get: vi.fn(),
    createReviewComment: vi.fn(),
    createReplyForReviewComment: vi.fn(),
    createReview: vi.fn(),
  },
  issues: { createComment: vi.fn(), listComments: vi.fn() },
  graphql: vi.fn(),
};

vi.mock("@octokit/rest", () => ({
  Octokit: vi.fn(() => mockOctokitInstance),
}));

const { RealGitHubClient } = await import("../../src/github/realGitHubClient.js");

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeClient() {
  return new RealGitHubClient("gh-token", makeLogger() as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("RealGitHubClient", () => {
  it("throws on malformed repo full name for any operation", async () => {
    const client = makeClient();
    await expect(client.getDefaultBranch("not-a-full-name")).rejects.toThrow(
      /Invalid repo format/,
    );
  });

  it("verifyRepoAccess resolves on success and wraps errors with guidance on failure", async () => {
    const client = makeClient();
    mockOctokitInstance.repos.get.mockResolvedValueOnce({ data: {} });
    await expect(client.verifyRepoAccess("acme/repo")).resolves.toBeUndefined();

    mockOctokitInstance.repos.get.mockRejectedValueOnce(new Error("Not Found"));
    await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
      /cannot access repo "acme\/repo".*Not Found/,
    );
  });

  it("verifyRepoAccess stringifies a non-Error throw from the API client", async () => {
    const client = makeClient();
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    mockOctokitInstance.repos.get.mockRejectedValueOnce("plain string failure");
    await expect(client.verifyRepoAccess("acme/repo")).rejects.toThrow(
      /Original: plain string failure/,
    );
  });

  it("getDefaultBranch returns the branch name from the API", async () => {
    const client = makeClient();
    mockOctokitInstance.repos.get.mockResolvedValueOnce({ data: { default_branch: "main" } });
    await expect(client.getDefaultBranch("acme/repo")).resolves.toBe("main");
  });

  it("getDefaultBranch wraps a failure with an operation-specific message", async () => {
    const client = makeClient();
    mockOctokitInstance.repos.get.mockRejectedValueOnce(new Error("boom"));
    await expect(client.getDefaultBranch("acme/repo")).rejects.toThrow(
      /GitHub getDefaultBranch failed for "acme\/repo".*boom/,
    );
  });

  it("createBranch resolves the default branch sha and creates a ref", async () => {
    const client = makeClient();
    mockOctokitInstance.repos.get.mockResolvedValueOnce({ data: { default_branch: "main" } });
    mockOctokitInstance.git.getRef.mockResolvedValueOnce({ data: { object: { sha: "sha123" } } });
    mockOctokitInstance.git.createRef.mockResolvedValueOnce({});

    await client.createBranch("acme/repo", "ai/feature");

    expect(mockOctokitInstance.git.createRef).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "refs/heads/ai/feature", sha: "sha123" }),
    );
  });

  it("createBranch swallows a 422 (branch already exists) without throwing", async () => {
    const client = makeClient();
    mockOctokitInstance.repos.get.mockResolvedValueOnce({ data: { default_branch: "main" } });
    mockOctokitInstance.git.getRef.mockResolvedValueOnce({ data: { object: { sha: "sha123" } } });
    const err = Object.assign(new Error("Reference already exists"), { status: 422 });
    mockOctokitInstance.git.createRef.mockRejectedValueOnce(err);

    await expect(client.createBranch("acme/repo", "ai/feature")).resolves.toBeUndefined();
  });

  it("createBranch rethrows wrapped error for non-422 failures", async () => {
    const client = makeClient();
    mockOctokitInstance.repos.get.mockResolvedValueOnce({ data: { default_branch: "main" } });
    mockOctokitInstance.git.getRef.mockRejectedValueOnce(new Error("network error"));

    await expect(client.createBranch("acme/repo", "ai/feature")).rejects.toThrow(
      /GitHub createBranch failed/,
    );
  });

  it("createDraftPR returns the new PR number on success", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.create.mockResolvedValueOnce({ data: { number: 42 } });

    await expect(
      client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
    ).resolves.toBe(42);
  });

  it("createDraftPR on 422 invalid-field error throws a wrapped, descriptive error", async () => {
    const client = makeClient();
    const err = Object.assign(
      new Error('Validation Failed: {"code":"invalid","field":"base"}'),
      { status: 422 },
    );
    mockOctokitInstance.pulls.create.mockRejectedValueOnce(err);

    await expect(
      client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });

  it("createDraftPR on 422 'already exists' looks up and returns the existing open PR", async () => {
    const client = makeClient();
    const err = Object.assign(new Error("A pull request already exists"), { status: 422 });
    mockOctokitInstance.pulls.create.mockRejectedValueOnce(err);
    mockOctokitInstance.pulls.list.mockResolvedValueOnce({ data: [{ number: 55 }] });

    await expect(
      client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
    ).resolves.toBe(55);
  });

  it("createDraftPR on 422 'already exists' with no matching open PR found rethrows wrapped error", async () => {
    const client = makeClient();
    const err = Object.assign(new Error("A pull request already exists"), { status: 422 });
    mockOctokitInstance.pulls.create.mockRejectedValueOnce(err);
    mockOctokitInstance.pulls.list.mockResolvedValueOnce({ data: [] });

    await expect(
      client.createDraftPR("acme/repo", "head", "main", "Title", "Body"),
    ).rejects.toThrow(/GitHub createDraftPR failed/);
  });

  it("commentOnPR posts an issue comment and wraps failures", async () => {
    const client = makeClient();
    mockOctokitInstance.issues.createComment.mockResolvedValueOnce({});
    await expect(client.commentOnPR("acme/repo", 1, "hi")).resolves.toBeUndefined();

    mockOctokitInstance.issues.createComment.mockRejectedValueOnce(new Error("rate limited"));
    await expect(client.commentOnPR("acme/repo", 1, "hi")).rejects.toThrow(
      /GitHub commentOnPR failed/,
    );
  });

  it("getPRDiff returns the raw diff text and wraps failures", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({ data: "diff --git a b" });
    await expect(client.getPRDiff("acme/repo", 1)).resolves.toBe("diff --git a b");

    mockOctokitInstance.pulls.get.mockRejectedValueOnce(new Error("not found"));
    await expect(client.getPRDiff("acme/repo", 1)).rejects.toThrow(/GitHub getPRDiff failed/);
  });

  it("markPRReady is a no-op when the PR is already not a draft", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({ data: { draft: false } });
    await client.markPRReady("acme/repo", 1);
    expect(mockOctokitInstance.graphql).not.toHaveBeenCalled();
  });

  it("markPRReady issues the markPullRequestReadyForReview mutation when draft", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({
      data: { draft: true, node_id: "PR_node123" },
    });
    mockOctokitInstance.graphql.mockResolvedValueOnce({});

    await client.markPRReady("acme/repo", 1);

    expect(mockOctokitInstance.graphql).toHaveBeenCalledWith(
      expect.stringContaining("markPullRequestReadyForReview"),
      { prId: "PR_node123" },
    );
  });

  it("listPRComments maps fields and defaults missing author/body", async () => {
    const client = makeClient();
    mockOctokitInstance.issues.listComments.mockResolvedValueOnce({
      data: [
        { id: 1, user: { login: "alice" }, body: "hello", created_at: "2026-01-01T00:00:00Z" },
        { id: 2, user: null, body: null, created_at: "2026-01-02T00:00:00Z" },
      ],
    });

    const comments = await client.listPRComments("acme/repo", 1);

    expect(comments).toEqual([
      { id: "1", author: "alice", body: "hello", createdAt: "2026-01-01T00:00:00Z" },
      { id: "2", author: "unknown", body: "", createdAt: "2026-01-02T00:00:00Z" },
    ]);
  });

  it("createPRReviewComment with a line posts an inline review comment", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({ data: { head: { sha: "sha1" } } });
    mockOctokitInstance.pulls.createReviewComment.mockResolvedValueOnce({ data: { id: 777 } });

    const id = await client.createPRReviewComment("acme/repo", 1, "finding", "src/a.ts", 10);

    expect(id).toBe(777);
    expect(mockOctokitInstance.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ line: 10, side: "RIGHT", commit_id: "sha1" }),
    );
  });

  it("createPRReviewComment falls back to a file-level comment when the line is not in the diff (422)", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({ data: { head: { sha: "sha1" } } });
    const lineErr = Object.assign(new Error("line not in diff"), { status: 422 });
    mockOctokitInstance.pulls.createReviewComment
      .mockRejectedValueOnce(lineErr)
      .mockResolvedValueOnce({ data: { id: 888 } });

    const id = await client.createPRReviewComment("acme/repo", 1, "finding", "src/a.ts", 10);

    expect(id).toBe(888);
    expect(mockOctokitInstance.pulls.createReviewComment).toHaveBeenCalledTimes(2);
    expect(mockOctokitInstance.pulls.createReviewComment).toHaveBeenLastCalledWith(
      expect.objectContaining({ subject_type: "file", body: expect.stringContaining("line 10") }),
    );
  });

  it("createPRReviewComment without a line posts a file-level comment directly", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({ data: { head: { sha: "sha1" } } });
    mockOctokitInstance.pulls.createReviewComment.mockResolvedValueOnce({ data: { id: 999 } });

    const id = await client.createPRReviewComment("acme/repo", 1, "finding", "src/a.ts");

    expect(id).toBe(999);
    expect(mockOctokitInstance.pulls.createReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ subject_type: "file" }),
    );
  });

  it("createPRReviewComment returns 0 (skips) when the overall request 422s outside the line-fallback path", async () => {
    const client = makeClient();
    const err = Object.assign(new Error("file not in diff"), { status: 422 });
    mockOctokitInstance.pulls.get.mockRejectedValueOnce(err);

    await expect(
      client.createPRReviewComment("acme/repo", 1, "finding", "src/a.ts"),
    ).resolves.toBe(0);
  });

  it("createPRReviewComment rethrows wrapped error for non-422 failures", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockRejectedValueOnce(new Error("server error"));

    await expect(
      client.createPRReviewComment("acme/repo", 1, "finding", "src/a.ts"),
    ).rejects.toThrow(/GitHub createPRReviewComment failed/);
  });

  it("createPRReviewComment rethrows a non-422 error from the line-level attempt (bubbles to the outer catch)", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.get.mockResolvedValueOnce({ data: { head: { sha: "sha1" } } });
    mockOctokitInstance.pulls.createReviewComment.mockRejectedValueOnce(
      new Error("server exploded"),
    );

    await expect(
      client.createPRReviewComment("acme/repo", 1, "finding", "src/a.ts", 10),
    ).rejects.toThrow(/GitHub createPRReviewComment failed/);
  });

  it("replyToReviewComment logs a debug message and resolves on success", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.createReplyForReviewComment.mockResolvedValueOnce({});

    await expect(
      client.replyToReviewComment("acme/repo", 1, 500, "thanks"),
    ).resolves.toBeUndefined();
    expect(mockOctokitInstance.pulls.createReplyForReviewComment).toHaveBeenCalledWith(
      expect.objectContaining({ comment_id: 500, body: "thanks" }),
    );
  });

  it("replyToReviewComment never throws -- logs a warning and swallows failures", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.createReplyForReviewComment.mockRejectedValueOnce(
      new Error("comment deleted"),
    );

    await expect(
      client.replyToReviewComment("acme/repo", 1, 500, "thanks"),
    ).resolves.toBeUndefined();
  });

  it("submitPRReview posts the review as given", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.createReview.mockResolvedValueOnce({});
    await client.submitPRReview("acme/repo", 1, "LGTM", "APPROVE");
    expect(mockOctokitInstance.pulls.createReview).toHaveBeenCalledWith(
      expect.objectContaining({ event: "APPROVE" }),
    );
  });

  it("submitPRReview falls back to COMMENT when GitHub refuses REQUEST_CHANGES on your own PR", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.createReview
      .mockRejectedValueOnce(new Error("Can not request changes on your own pull request"))
      .mockResolvedValueOnce({});

    await client.submitPRReview("acme/repo", 1, "needs work", "REQUEST_CHANGES");

    expect(mockOctokitInstance.pulls.createReview).toHaveBeenCalledTimes(2);
    expect(mockOctokitInstance.pulls.createReview).toHaveBeenLastCalledWith(
      expect.objectContaining({ event: "COMMENT" }),
    );
  });

  it("submitPRReview rethrows wrapped error for other failures", async () => {
    const client = makeClient();
    mockOctokitInstance.pulls.createReview.mockRejectedValueOnce(new Error("server down"));

    await expect(
      client.submitPRReview("acme/repo", 1, "needs work", "REQUEST_CHANGES"),
    ).rejects.toThrow(/GitHub submitPRReview failed/);
  });
});
